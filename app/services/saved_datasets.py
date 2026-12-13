"""Validate snapshots and reuse publication-backed media for saved datasets."""

import hashlib
import json
from urllib.parse import quote
from uuid import UUID

from fastapi import HTTPException
from loguru import logger
from pydantic import ValidationError

from repositories.dataset import DatasetRepository
from schemas.datasets import DatasetExportRequest
from schemas.saved_datasets import VerifiedSnapshot
from search.publication import download_selections


def content_hash(payload):
    data = payload.model_dump(mode="json", include={"query_history", "model_version", "items"})
    for item in data["items"]:
        # Publication fields are verified independently, not user-editable content.
        for key in ("entity_type", "video_id", "start_seconds", "end_seconds"):
            item.pop(key, None)
        item["metadata"].pop("originalStartSeconds", None)
        item["metadata"].pop("originalEndSeconds", None)
    return hashlib.sha256(
        json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()
    ).hexdigest()


def matches(item, source):
    return bool(
        source
        and item.publication_id
        and item.publication_id == source["run_id"]
        and item.entity_type == source["entity_type"]
        and str(item.video_id) == source["video_id"]
    )


async def resolve_items(payload, previous_items=()):
    try:
        sources = await download_selections({str(item.point_id) for item in payload.items})
    except Exception as exc:
        raise HTTPException(
            503, "Cannot verify source publications; your draft is preserved"
        ) from exc
    previous_by_id = {str(item.point_id): item for item in previous_items}
    rows = []
    for position, item in enumerate(payload.items):
        source = sources.get(str(item.point_id))
        previous = previous_by_id.get(str(item.point_id))
        if previous and previous.publication_id and not matches(previous, source):
            if item.entity_type not in {"unknown", previous.entity_type} or (
                item.video_id is not None and item.video_id != previous.video_id
            ):
                raise HTTPException(422, "Selection identity does not match the saved snapshot")
            if item.start_seconds is not None and (
                previous.start_seconds is None
                or abs(item.start_seconds - previous.start_seconds) > 0.001
                or abs(item.end_seconds - previous.end_seconds) > 0.001
            ):
                raise HTTPException(422, "Selection interval does not match the saved snapshot")
            # Editing labels must not silently repin an item to a replacement publication.
            rows.append(
                dict(
                    point_id=previous.point_id,
                    entity_type=previous.entity_type,
                    video_id=previous.video_id,
                    publication_id=previous.publication_id,
                    position=position,
                    start_seconds=previous.start_seconds,
                    end_seconds=previous.end_seconds,
                    snapshot=item.metadata.model_dump(mode="json"),
                    verified_snapshot=previous.verified_snapshot,
                )
            )
            continue
        kind = source["entity_type"] if source else item.entity_type
        if source and item.entity_type not in {"unknown", kind}:
            raise HTTPException(422, "Selection type does not match the published identity")
        if source and item.video_id and str(item.video_id) != source["video_id"]:
            raise HTTPException(422, "Selection video does not match the publication")
        if kind == "keyframe" and (item.start_seconds is not None or item.end_seconds is not None):
            raise HTTPException(422, "A keyframe cannot have a clip interval")
        start = source.get("ts_start_s") if source else item.start_seconds
        end = source.get("ts_end_s") if source else item.end_seconds
        snapshot = item.metadata.model_dump(mode="json")
        if kind == "unknown":
            snapshot.update(originalStartSeconds=start, originalEndSeconds=end)
            start, end = None, None
        if (
            source
            and item.start_seconds is not None
            and (abs(item.start_seconds - start) > 0.001 or abs(item.end_seconds - end) > 0.001)
        ):
            raise HTTPException(422, "Selection interval does not match the publication")
        verified = (
            {
                key: source.get(key)
                for key in (
                    "caption",
                    "caption_source",
                    "scene_type",
                    "weather",
                    "time_of_day",
                    "objects",
                    "semantic_scene_id",
                    "keyframe_id",
                    "timestamp_ms",
                    "frame_index",
                )
            }
            if source
            else {}
        )
        try:
            verified = VerifiedSnapshot.model_validate(verified).model_dump(mode="json")
        except ValidationError as exc:
            raise HTTPException(
                503, "Published metadata cannot be stored within snapshot limits"
            ) from exc
        rows.append(
            dict(
                point_id=item.point_id,
                entity_type=kind,
                video_id=UUID(source["video_id"]) if source else item.video_id,
                publication_id=source["run_id"] if source else None,
                position=position,
                start_seconds=start,
                end_seconds=end,
                snapshot=snapshot,
                verified_snapshot=verified,
            )
        )
    if (
        len(json.dumps([row["verified_snapshot"] for row in rows], ensure_ascii=False).encode())
        > 512 * 1024
    ):
        raise HTTPException(422, "Verified snapshots exceed 512 KiB; split the dataset")
    return rows


def summary(dataset, count, videos):
    queries = [query for query in dataset.query_history if query.strip()]
    return dict(
        id=dataset.id,
        primary_query=queries[0] if queries else None,
        query_count=len(queries),
        status="exported" if dataset.last_exported_version == dataset.version else "ready",
        version=dataset.version,
        created_at=dataset.created_at,
        updated_at=dataset.updated_at,
        saved_at=dataset.saved_at,
        imported_at=dataset.imported_at,
        last_export_at=dataset.last_export_at,
        item_count=count,
        video_count=videos,
    )


async def detail(owner, identifier, *, resolve=True, expected_hash=None):
    dataset, items = await DatasetRepository().detail(owner, identifier)
    if expected_hash is not None and dataset.content_hash != expected_hash:
        raise HTTPException(409, "Dataset changed while saving; your draft is preserved")
    source_error = None
    sources = {}
    if resolve:
        try:
            sources = await download_selections({str(item.point_id) for item in items})
        except Exception:
            logger.warning("Saved dataset sources could not be verified")
            source_error = (
                "Source availability could not be verified; the saved snapshot is preserved"
            )

    result = summary(dataset, len(items), len({item.video_id for item in items if item.video_id}))
    result.update(
        client_reference=dataset.client_reference,
        query_history=dataset.query_history,
        model_version=dataset.model_version,
        items=[],
        source_error=source_error,
    )
    for item in items:
        available = matches(item, sources.get(str(item.point_id)))
        result["items"].append(
            dict(
                point_id=item.point_id,
                entity_type=item.entity_type,
                video_id=item.video_id,
                publication_id=item.publication_id,
                start_seconds=item.start_seconds,
                end_seconds=item.end_seconds,
                metadata=item.snapshot,
                verified_snapshot=item.verified_snapshot,
                available=available,
                thumbnail=f"/api/v1/media/thumbnail/{item.point_id}" if available else None,
                preview_url=f"/api/v1/media/video/{item.video_id}?publication_id={quote(item.publication_id, safe='')}"
                if available
                else None,
            )
        )
    return result


async def save(owner, payload, identifier=None, *, imported=False):
    repository = DatasetRepository()
    digest = content_hash(payload)
    previous_items = ()
    if identifier is None:
        existing = await repository.by_reference(owner, payload.client_reference)
        if existing:
            if existing.content_hash != digest:
                raise HTTPException(409, "This draft reference already has different saved content")
            return await detail(owner, existing.id, resolve=False, expected_hash=digest)
    else:
        current, previous_items = await repository.detail(owner, identifier)
        if current.version != payload.version:
            raise HTTPException(409, "Dataset changed elsewhere; your draft is preserved")
    items = await resolve_items(payload, previous_items)
    if identifier is None:
        identifier = await repository.create(owner, payload, digest, items, imported=imported)
    else:
        identifier = await repository.replace(owner, identifier, payload, digest, items)
    return await detail(owner, identifier, resolve=False, expected_hash=digest)


async def export_snapshot(owner, identifier, options):
    dataset, items = await DatasetRepository().detail(owner, identifier)
    request = DatasetExportRequest(
        dataset_id=str(dataset.id),
        title=next((query.strip() for query in dataset.query_history if query.strip()), "dataset")[
            :255
        ],
        **options.model_dump(),
        items=[dict(point_id=item.point_id, query=item.snapshot.get("query")) for item in items],
    )
    expected = {
        str(item.point_id): dict(
            entity_type=item.entity_type,
            video_id=str(item.video_id),
            publication_id=item.publication_id,
        )
        for item in items
    }
    return request, dataset.version, expected
