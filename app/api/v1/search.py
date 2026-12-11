"""Semantic scene-search endpoint.

Maps the retrieval outcome onto the response contract in
:mod:`schemas.search`. Two mappings are worth stating because they are the ones a
reader is most likely to assume differently:

``total`` counts **videos**; ``total_chunks`` counts admitted ANN chunk candidates.
Each video result includes only chunks admitted by a selected tower and cutoff.
Legacy keyframe count fields remain aliases for older clients.

``thumbnail_url`` points at this API rather than at object storage. A presigned
URL would require the browser to reach the object store directly, which it
generally cannot, and would put a credentialed URL in the page. The proxy in
:mod:`api.v1.media` keeps the URL stable, relative, and cacheable.
"""

from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException, status
from loguru import logger

from core.config import get_settings
from core.privacy import (
    PLAYBACK_VERSION,
    THUMBNAIL_VERSION,
    is_anonymized_playback,
    is_anonymized_thumbnail,
)
from core.tracer import record_request, update_trace
from schemas.search import SearchRequest, SearchResponse, SearchResult
from search.cursor import CursorError
from search.engine import PlannerUnavailable, SearchOutcome, VideoMatch, get_search_engine

router = APIRouter(prefix="/search", tags=["search"])

# Keyframes are instants, but a result the user can watch needs a span, so each
# one is presented as a short window opening at the matched moment. This is a
# presentation default, not a claim that the index stores segments.
KEYFRAME_WINDOW_S = 4.0


def _to_result(match: VideoMatch) -> SearchResult:
    keyframe = match.keyframe
    end_timestamp = keyframe.end_timestamp_s or (keyframe.timestamp_s + KEYFRAME_WINDOW_S)
    objects_list: list[str] = []
    if keyframe.retrieval_tags:
        objects_list.extend(keyframe.retrieval_tags)
    if keyframe.vehicles:
        objects_list.extend(keyframe.vehicles)
    if keyframe.people:
        objects_list.extend(keyframe.people)
    objects_list.extend(value for value in keyframe.objects if value not in objects_list)

    return SearchResult(
        id=keyframe.point_id,
        video_id=keyframe.video_id,
        ts_start_s=keyframe.timestamp_s,
        ts_end_s=end_timestamp,
        video_second=keyframe.timestamp_s,
        score=match.score,
        thumbnail_url=(
            f"/api/v1/media/thumbnail/{keyframe.point_id}?v={THUMBNAIL_VERSION}"
            if is_anonymized_thumbnail(keyframe.thumbnail_key)
            else None
        ),
        preview_url=(
            f"/api/v1/media/clip/{keyframe.point_id}?v={PLAYBACK_VERSION}"
            if is_anonymized_playback(keyframe.video_key)
            else None
        ),
        caption=keyframe.caption or None,
        frame_no=keyframe.frame_no if keyframe.frame_no >= 0 else None,
        representative_timestamp_s=keyframe.representative_timestamp_s,
        representative_frame_index=keyframe.representative_frame_index,
        objects=objects_list,
        weather=keyframe.weather,
        time_of_day=keyframe.time_of_day,
        scene_type=keyframe.scene_type,
        retrieval_tags=list(keyframe.retrieval_tags),
        metadata=keyframe.metadata,
        keyframes_matched=match.keyframes_matched,
        chunks_matched=match.keyframes_matched,
        keyframes_in_video=match.keyframes_in_video,
        contradicting_moments=match.contradicting_moments,
        confirmed=list(match.confirmed),
        denied=list(match.denied),
        matched_moments=[
            {
                "id": moment.point_id,
                "timestamp_s": moment.timestamp_s,
                "ts_start_s": moment.timestamp_s,
                "ts_end_s": moment.end_timestamp_s or (moment.timestamp_s + KEYFRAME_WINDOW_S),
                "video_second": moment.timestamp_s,
                "caption": moment.caption,
                "frame_no": moment.frame_no if moment.frame_no >= 0 else None,
                "representative_timestamp_s": moment.representative_timestamp_s,
                "representative_frame_index": moment.representative_frame_index,
                "weather": moment.weather,
                "time_of_day": moment.time_of_day,
                "scene_type": moment.scene_type,
                "retrieval_tags": list(moment.retrieval_tags),
                "is_primary": moment.point_id == keyframe.point_id,
                **(
                    {"evidence": match.evidence[moment.point_id].model_dump()}
                    if moment.point_id in match.evidence
                    else {}
                ),
                "similarity_scores": match.moment_similarities.get(moment.point_id, {}),
                "thumbnail_url": (
                    f"/api/v1/media/thumbnail/{moment.point_id}?v={THUMBNAIL_VERSION}"
                    if is_anonymized_thumbnail(moment.thumbnail_key)
                    else None
                ),
            }
            for moment in match.matched_keyframes
        ],
        score_breakdown=dict(match.signals) or None,
    )


def _to_response(request: SearchRequest, outcome: SearchOutcome) -> SearchResponse:
    return SearchResponse(
        query=request.query,
        strategy=request.strategy,
        plan=outcome.plan,
        mode=request.mode or get_settings().search.mode,
        filters_applied=request.filters,
        results=[_to_result(match) for match in outcome.matches],
        total=outcome.total_videos,
        total_keyframes=outcome.total_keyframes,
        total_chunks=outcome.total_keyframes,
        interpreted_query=outcome.parsed.semantic_text,
        required_concepts=list(outcome.parsed.required),
        excluded_concepts=list(outcome.parsed.excluded),
        unmatched_terms=list(outcome.parsed.unmatched_exclusions),
        exhaustive=outcome.exhaustive,
        signals_used=list(outcome.signals_used),
        similarity_floor=outcome.similarity_floor,
        below_threshold=outcome.below_threshold,
        degraded=outcome.degraded,
        unconfirmed_concepts=list(outcome.unconfirmed_concepts),
        next_cursor=outcome.next_cursor,
        took_ms=outcome.took_ms,
        model_version=outcome.model_version or "not_queried",
    )


@router.post("", response_model=SearchResponse, summary="Search scenes by description")
async def search_scenes(request: SearchRequest) -> SearchResponse:
    """Search published chunks using only the explicitly selected vector towers."""

    with record_request(request.query, "search", request.strategy):
        effective_mode = request.mode or get_settings().search.mode

        engine = get_search_engine()
        try:
            outcome = await engine.search(
                request.query,
                limit=request.limit,
                cursor=request.cursor,
                mode=effective_mode,
                strategy=request.strategy,
                filters=request.filters,
                video_ids=request.filters.video_ids,
                min_score=(
                    get_settings().search.min_score
                    if request.min_score is None
                    else request.min_score
                ),
                explain=request.explain,
            )
        except PlannerUnavailable as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except CursorError as exc:
            # A stale or foreign cursor is a bad request. Returning a 500 here would
            # send the reader looking for a server fault.
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
            ) from exc
        except Exception as exc:
            logger.error("Scene search failed: {}", type(exc).__name__)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Search is unavailable; the vector index or encoder could not be reached",
            ) from exc

        update_trace(
            status="degraded" if outcome.degraded else "ok",
            matches_count=len(outcome.matches),
            mode=effective_mode,
        )
        resp = _to_response(request, outcome)
        try:
            from api.v1.media import precache_search_results

            asyncio.create_task(precache_search_results(outcome.matches))
        except Exception:
            pass
        return resp


__all__ = ["router"]
