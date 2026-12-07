"""Scene request openings must not leak into drafts or consume scene constraints."""

from unittest.mock import AsyncMock

import pytest

from schemas.chat import ChatRequest, SuggestedQuery
from services.assistant_query_context import QueryRewrite, scene_request_body
from services.chat_agent import ModelAnswer, SceneSearchQAAgent, explicit_scene_query

SCENE = "xe ô tô dừng đèn đỏ"


@pytest.mark.parametrize(
    "message",
    [
        "tìm cho tôi những video có " + SCENE,
        "tìm giúp mình các đoạn video về " + SCENE,
        "bạn tìm hộ tôi vài clip có " + SCENE,
        "hãy tìm kiếm cho mình một số video có " + SCENE,
        "cho tôi xem những video có " + SCENE,
        "mình muốn tìm các video có " + SCENE,
        "viết một câu query để tìm cho tôi những video có " + SCENE,
        "tìm cho tôi xem những video có " + SCENE,
    ],
)
def test_equivalent_request_openings_leave_only_the_scene(message):
    assert explicit_scene_query(message) == SCENE


@pytest.mark.parametrize(
    "message,scene",
    [
        ("tìm cho tôi những video có hai ô tô dừng đèn đỏ", "hai ô tô dừng đèn đỏ"),
        ("tìm các video không có người đi bộ", "không có người đi bộ"),
        ("cho mình xem vài clip có một xe máy rẽ trái", "một xe máy rẽ trái"),
        ("tìm những ô tô dừng trước đèn đỏ", "những ô tô dừng trước đèn đỏ"),
        ("viết query tôi đi qua ngã tư ban đêm", "tôi đi qua ngã tư ban đêm"),
        ("tìm tôi đang đi bộ qua đường", "tôi đang đi bộ qua đường"),
        ("tìm video xe dừng cạnh biển ghi chữ video", "xe dừng cạnh biển ghi chữ video"),
        (
            "tìm video xe đi qua cửa hàng có tên Tìm Cho Tôi",
            "xe đi qua cửa hàng có tên Tìm Cho Tôi",
        ),
    ],
)
def test_only_request_media_quantity_is_removed(message, scene):
    assert explicit_scene_query(message) == scene


@pytest.mark.parametrize(
    "message",
    [
        "tìm cho tôi những video",
        "cho tôi xem các video có",
        "viết query",
        "xe đi qua biển ghi chữ tìm cho tôi những video",
        '"cho tôi những video có ô tô dừng lại" là nội dung trên biển',
    ],
)
def test_absent_or_quoted_request_is_not_extracted(message):
    assert scene_request_body(message) is None


@pytest.mark.parametrize("legacy", [False, True])
async def test_reported_chain_cleans_new_and_preexisting_context(monkeypatch, legacy):
    agent = SceneSearchQAAgent()
    normal = AsyncMock(
        return_value=ModelAnswer(
            reply="Đã chọn hướng dẫn phù hợp.",
            intent="query_help",
            answer_ids=["query.draft"],
            reference_ids=["query"],
        )
    )
    rewriter = AsyncMock(return_value=QueryRewrite(decision="rewrite", text=SCENE + " vào ban đêm"))
    monkeypatch.setattr(agent, "_call_llm", normal)
    monkeypatch.setattr(agent, "_call_query_rewriter", rewriter)
    if legacy:
        previous = SuggestedQuery(text="cho tôi những video có " + SCENE, language="vi")
    else:
        first = await agent.chat(ChatRequest(message="tìm cho tôi những video có " + SCENE))
        assert first.suggested_queries[0].text == SCENE
        previous = first.query_context
    result = await agent.chat(ChatRequest(message="vào ban đêm nữa", query_context=previous))
    assert result.fallback_reason is None
    assert result.suggested_queries[0].text == SCENE + " vào ban đêm"
    assert result.query_context == result.suggested_queries[0]
    assert rewriter.await_args.args[0].text == SCENE
