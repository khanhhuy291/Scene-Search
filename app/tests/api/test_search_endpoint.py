"""The search endpoint's response contract.

These assertions are the frontend's contract. Each one corresponds to something
the UI reads directly, so a change here is a change to what renders.
"""

from __future__ import annotations

from dataclasses import replace

import pytest

from search.catalog import Keyframe
from search.engine import SearchOutcome, VideoMatch
from search.query import ParsedQuery


def _keyframe(*, thumbnail: bool = True, video_key: bool = True) -> Keyframe:
    return Keyframe(
        point_id="11111111-2222-3333-4444-555555555555",
        video_id="00c17a92-d4803287",
        timestamp_s=18.93,
        frame_no=568,
        caption="A rainy street with no visible pedestrians.",
        thumbnail_key="videos/x/segments/y/thumbnail-yolo-v1/job.jpg" if thumbnail else None,
        video_key="videos/x.mov" if video_key else None,
    )


def _outcome(**overrides: object) -> SearchOutcome:
    match = VideoMatch(
        keyframe=overrides.pop("keyframe", None) or _keyframe(),
        score=0.0271,
        keyframes_matched=25,
        signals={"visual": 0.0164, "caption_text": 0.0107},
    )
    defaults: dict[str, object] = {
        "parsed": ParsedQuery(
            raw="rainy day without people", semantic_text="rainy day without people"
        ),
        "matches": (match,),
        "total_videos": 563,
        "total_keyframes": 2525,
        "exhaustive": False,
        "signals_used": ("visual", "caption_text"),
        "next_cursor": "abc123",
        "took_ms": 164.2,
    }
    defaults.update(overrides)
    return SearchOutcome(**defaults)  # type: ignore[arg-type]


class StubEngine:
    def __init__(self, outcome: SearchOutcome) -> None:
        self.outcome = outcome
        self.calls: list[dict[str, object]] = []

    async def search(self, query: str, **kwargs: object) -> SearchOutcome:
        self.calls.append({"query": query, **kwargs})
        return self.outcome


@pytest.fixture
def stub_engine(monkeypatch: pytest.MonkeyPatch):
    def install(outcome: SearchOutcome) -> StubEngine:
        engine = StubEngine(outcome)
        monkeypatch.setattr("api.v1.search.get_search_engine", lambda: engine)
        return engine

    return install


@pytest.mark.asyncio
async def test_totals_count_videos_and_keyframes_separately(client, stub_engine) -> None:
    """``total`` describes the list it accompanies.

    Results are one per video, so a total counting keyframes would contradict the
    results and would mislead anyone sizing a training set.
    """

    stub_engine(_outcome())
    response = await client.post("/api/v1/search", json={"query": "rainy day without people"})

    body = response.json()
    assert response.status_code == 200
    assert body["total"] == 563
    assert body["total_keyframes"] == body["total_chunks"] == 2525
    assert len(body["results"]) == 1


@pytest.mark.asyncio
async def test_interpretation_is_echoed_so_it_can_be_corrected(client, stub_engine) -> None:
    stub_engine(_outcome())
    response = await client.post("/api/v1/search", json={"query": "rainy day without people"})

    body = response.json()
    assert body["interpreted_query"] == "rainy day without people"
    assert body["required_concepts"] == []
    assert body["excluded_concepts"] == []
    assert body["exhaustive"] is False


@pytest.mark.asyncio
async def test_thumbnail_url_points_at_this_api_not_object_storage(client, stub_engine) -> None:
    """A presigned object-store URL would be unreachable from the browser.

    It would also put a credentialed URL in the page. The proxy path keeps it
    relative and stable.
    """

    stub_engine(_outcome())
    response = await client.post("/api/v1/search", json={"query": "rainy day"})

    result = response.json()["results"][0]
    assert result["thumbnail_url"] == (
        "/api/v1/media/thumbnail/11111111-2222-3333-4444-555555555555?v=yolo-v1"
    )
    assert result["preview_url"] is None


@pytest.mark.asyncio
async def test_verified_playback_is_advertised(client, stub_engine) -> None:
    keyframe = replace(_keyframe(), video_key="videos/x/playback-yolo-v1/job.mp4")
    stub_engine(_outcome(keyframe=keyframe))
    response = await client.post("/api/v1/search", json={"query": "rainy day"})
    assert response.json()["results"][0]["preview_url"] == (
        f"/api/v1/media/clip/{keyframe.point_id}?v=yolo-v1"
    )


@pytest.mark.asyncio
async def test_missing_thumbnail_is_null_rather_than_a_broken_url(client, stub_engine) -> None:
    stub_engine(_outcome(keyframe=_keyframe(thumbnail=False, video_key=False)))
    response = await client.post("/api/v1/search", json={"query": "rainy day"})

    result = response.json()["results"][0]
    assert result["thumbnail_url"] is None
    assert result["preview_url"] is None
    # The caption still arrives, so the card has something to render.
    assert result["caption"]


@pytest.mark.asyncio
async def test_results_are_chunk_windows_without_removed_granularity(client, stub_engine) -> None:
    # The index holds keyframes only. Echoing back "segment" because the request
    # defaulted to one would be a claim the data does not support, and the review
    # flow would store it.
    stub_engine(_outcome())
    response = await client.post("/api/v1/search", json={"query": "rainy day"})

    result = response.json()["results"][0]
    assert "granularity" not in result
    assert result["chunks_matched"] == 25
    assert result["ts_end_s"] > result["ts_start_s"]


@pytest.mark.asyncio
async def test_result_carries_the_evidence_the_card_shows(client, stub_engine) -> None:
    stub_engine(_outcome())
    response = await client.post("/api/v1/search", json={"query": "rainy day without people"})

    result = response.json()["results"][0]
    assert result["keyframes_matched"] == 25
    assert result["confirmed"] == []
    assert result["denied"] == []
    assert result["frame_no"] == 568


@pytest.mark.asyncio
async def test_removed_search_rules_are_rejected(client, stub_engine) -> None:
    engine = stub_engine(_outcome())
    for option in [
        {"require": ["rain"]},
        {"exclude": []},
        {"agentic": True},
        {"rerank": True},
        {"mode": "visual"},
        {"mode": "hybrid"},
        {"granularity": "frame"},
        {"granularity": "segment"},
    ]:
        response = await client.post("/api/v1/search", json={"query": "rain", **option})
        assert response.status_code == 422
    assert not engine.calls


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "mode", ["siglip", "qwen", "caption", "siglip_qwen_rrf", "qwen_caption_rrf"]
)
async def test_selected_mode_overrides_server_default(client, stub_engine, mode):
    from core.config import get_settings

    get_settings().search.mode = "qwen"
    engine = stub_engine(_outcome())
    response = await client.post("/api/v1/search", json={"query": "rain", "mode": mode})
    assert response.status_code == 200
    assert engine.calls[0]["mode"] == mode
    assert response.json()["mode"] == mode


@pytest.mark.asyncio
async def test_structured_filters_and_cutoff_are_forwarded(client, stub_engine) -> None:
    engine = stub_engine(_outcome())
    response = await client.post(
        "/api/v1/search",
        json={
            "query": "rainy road",
            "min_score": 0.4,
            "filters": {
                "dataset": ["uploads"],
                "weather": ["rain"],
                "objects_all": ["car"],
                "time_range_s": [5, 20],
            },
        },
    )

    assert response.status_code == 200
    assert engine.calls[0]["min_score"] == 0.4
    assert "granularity" not in engine.calls[0]
    forwarded = engine.calls[0]["filters"]
    assert forwarded.dataset == ["uploads"]
    assert forwarded.weather == ["rain"]
    assert forwarded.objects_all == ["car"]
    assert forwarded.time_range_s == (5.0, 20.0)
    assert response.json()["filters_applied"]["dataset"] == ["uploads"]


@pytest.mark.asyncio
async def test_an_out_of_corpus_query_is_an_answer_not_a_failure(client, stub_engine) -> None:
    """A 200 with no results, and the reason attached.

    The UI has to phrase "nothing here looks like that" differently from "your
    filters excluded everything", so the cause travels with the empty list rather
    than being guessed at from its length.
    """

    stub_engine(
        _outcome(
            matches=(),
            total_videos=0,
            total_keyframes=0,
            exhaustive=False,
            next_cursor=None,
            similarity_floor=0.09,
            below_threshold=True,
        )
    )
    response = await client.post("/api/v1/search", json={"query": "spiderman"})

    body = response.json()
    assert response.status_code == 200
    assert body["results"] == []
    assert body["below_threshold"] is True
    assert body["similarity_floor"] == 0.09


@pytest.mark.asyncio
async def test_a_concept_nothing_confirms_is_named_in_the_response(client, stub_engine) -> None:
    stub_engine(
        _outcome(matches=(), total_videos=0, next_cursor=None, unconfirmed_concepts=("snow",))
    )
    response = await client.post("/api/v1/search", json={"query": "snowy day"})

    assert response.json()["unconfirmed_concepts"] == ["snow"]


@pytest.mark.asyncio
async def test_a_stale_cursor_is_a_client_error(client, stub_engine, monkeypatch) -> None:
    from search.cursor import CursorError

    class Failing:
        async def search(self, *args: object, **kwargs: object) -> SearchOutcome:
            raise CursorError("cursor belongs to a different query")

    monkeypatch.setattr("api.v1.search.get_search_engine", lambda: Failing())
    response = await client.post(
        "/api/v1/search", json={"query": "rainy day", "cursor": "not-this-query"}
    )

    assert response.status_code == 400


@pytest.mark.asyncio
async def test_an_empty_query_is_rejected_before_retrieval(client) -> None:
    response = await client.post("/api/v1/search", json={"query": "   "})
    assert response.status_code == 422


@pytest.mark.asyncio
async def test_server_default_cutoff_is_forwarded_and_explicit_zero_is_preserved(
    client, stub_engine
):
    from core.config import get_settings

    get_settings().search.min_score = 0.4
    engine = stub_engine(_outcome())
    await client.post("/api/v1/search", json={"query": "rain"})
    await client.post("/api/v1/search", json={"query": "rain", "min_score": 0})
    assert [call["min_score"] for call in engine.calls] == [0.4, 0]


@pytest.mark.asyncio
async def test_moment_similarity_scores_are_exposed_without_claiming_verified_concepts(
    client, stub_engine
):
    outcome = _outcome()
    moment = outcome.matches[0].keyframe
    match = replace(
        outcome.matches[0],
        matched_keyframes=(moment,),
        moment_similarities={moment.point_id: {"qwen": 0.6}},
    )
    stub_engine(replace(outcome, matches=(match,)))
    response = await client.post("/api/v1/search", json={"query": "rain"})
    result = response.json()["results"][0]
    assert result["matched_moments"][0]["similarity_scores"] == {"qwen": 0.6}
    assert result["confirmed"] == []


async def test_agent_strategy_is_independent_of_vector_mode(client, stub_engine):
    engine = stub_engine(_outcome())
    response = await client.post(
        "/api/v1/search", json={"query": "rain", "strategy": "agentic", "mode": "caption"}
    )
    assert response.status_code == 200
    assert response.json()["strategy"] == engine.calls[0]["strategy"] == "agentic"
    assert engine.calls[0]["mode"] == "caption"


async def test_planner_invalid_response_returns_service_error(client, monkeypatch):
    import httpx

    async def active(scope):
        return {"video": "published"}

    original_post = httpx.AsyncClient.post

    async def post(self, url, **kwargs):
        if url.endswith("/chat/completions"):
            return httpx.Response(
                200,
                request=httpx.Request("POST", url),
                json={"choices": [{"message": {"content": "{}"}}]},
            )
        return await original_post(self, url, **kwargs)

    monkeypatch.setattr("search.engine.active_publications", active)
    monkeypatch.setattr(httpx.AsyncClient, "post", post)
    response = await client.post("/api/v1/search", json={"query": "rain", "strategy": "agentic"})
    assert response.status_code == 503
    assert "planner" in response.json()["detail"]
