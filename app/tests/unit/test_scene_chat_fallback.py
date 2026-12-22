from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import httpx
import pytest
from pydantic import SecretStr

from schemas.chat import SceneChatRequest
from services import scene_chat


def _status_error(code: int) -> httpx.HTTPStatusError:
    request = httpx.Request("POST", "https://example.com")
    return httpx.HTTPStatusError(
        "test response", request=request, response=httpx.Response(code, request=request)
    )


@pytest.fixture
def scene(monkeypatch):
    video_id = uuid4()
    point = SimpleNamespace(
        video_id=str(video_id),
        ingestion_run_id=uuid4(),
        thumbnail_key=None,
        caption="Stored caption",
        weather=None,
        time_of_day=None,
        objects=[],
    )
    segment = SimpleNamespace(ts_start_s=12.0, ts_end_s=20.0)
    video = SimpleNamespace(id=video_id, preview_object_key=None, preview_blurred=False)
    llm = SimpleNamespace(
        base_url=scene_chat._NVIDIA_URL,
        api_key=SecretStr("test-nvidia"),
        model="test-model",
        gemini_scene_api_key=SecretStr("test-gemini"),
    )
    monkeypatch.setattr(scene_chat, "get_settings", lambda: SimpleNamespace(llm=llm))
    monkeypatch.setattr(scene_chat, "get_qdrant_client", lambda: object())
    monkeypatch.setattr(scene_chat, "published_keyframe", AsyncMock(return_value=point))
    monkeypatch.setattr(scene_chat, "_get_scene", AsyncMock(return_value=(segment, video, [])))
    images = [(12.0, b"first"), (13.0, b"second")]
    monkeypatch.setattr(scene_chat, "_read_frames", lambda *_: images)
    publications = AsyncMock(return_value={point.video_id: point.ingestion_run_id})
    monkeypatch.setattr(scene_chat, "active_publications", publications)
    return SimpleNamespace(
        id=uuid4(),
        images=images,
        llm=llm,
        publications=publications,
    )


@pytest.mark.parametrize(
    ("code", "consent", "configured", "fallback"),
    [
        (503, True, True, True),
        (503, False, True, False),
        (503, True, False, False),
        (401, True, True, False),
        (429, True, True, False),
    ],
)
async def test_only_consented_nvidia_outages_use_gemini(
    monkeypatch, scene, code, consent, configured, fallback
):
    if not configured:
        scene.llm.gemini_scene_api_key = None
    nvidia = AsyncMock(side_effect=_status_error(code))
    gemini = AsyncMock(
        return_value=scene_chat.ImageAnswer(answer="A car.", uncertain=False, evidence_frames=[1])
    )
    monkeypatch.setattr(scene_chat, "_ask_nvidia", nvidia)
    monkeypatch.setattr(scene_chat, "_ask_gemini", gemini)
    response = await scene_chat.review_scene(
        SceneChatRequest(
            scene_id=scene.id, analyze_images=True, allow_gemini_fallback=consent, question="A car?"
        )
    )

    assert response is not None
    assert response.gemini_fallback_enabled is configured
    if fallback:
        gemini.assert_awaited_once_with("A car?", scene.images, "test-gemini", "quick", False)
        assert response.status == "analyzed"
        assert response.analysis_provider == "gemini"
        assert response.evidence_seconds == [12.0]
    else:
        gemini.assert_not_awaited()
        assert response.status == ("rate_limited" if code == 429 else "unavailable")
        assert response.analysis_provider == "nvidia"


async def test_gemini_quota_error_preserves_scene(monkeypatch, scene):
    monkeypatch.setattr(scene_chat, "_ask_nvidia", AsyncMock(side_effect=_status_error(503)))
    gemini = AsyncMock(side_effect=_status_error(429))
    monkeypatch.setattr(scene_chat, "_ask_gemini", gemini)
    result = await scene_chat.review_scene(
        SceneChatRequest(scene_id=scene.id, analyze_images=True, allow_gemini_fallback=True)
    )
    assert result is not None
    assert result.status == "rate_limited"
    assert result.analysis_provider == "gemini"
    assert result.caption == "Stored caption"
    gemini.assert_awaited_once()


async def test_scene_unpublished_before_fallback_is_not_sent(monkeypatch, scene):
    monkeypatch.setattr(scene_chat, "_ask_nvidia", AsyncMock(side_effect=_status_error(503)))
    gemini = AsyncMock()
    monkeypatch.setattr(scene_chat, "_ask_gemini", gemini)
    scene.publications.side_effect = [scene.publications.return_value, {}]

    result = await scene_chat.review_scene(
        SceneChatRequest(scene_id=scene.id, analyze_images=True, allow_gemini_fallback=True)
    )
    assert result is None
    gemini.assert_not_awaited()
