"""Reported casual requests: usable short scenes, polite wrappers and follow-ups."""

from unittest.mock import AsyncMock

import pytest

from schemas.chat import ChatRequest, SuggestedQuery
from services.assistant_query_context import (
    QueryRewrite,
    edit_constraints_preserved,
    strip_query_politeness,
)
from services.chat_agent import ModelAnswer, SceneSearchQAAgent, explicit_scene_query


@pytest.mark.parametrize(
    "message,scene",
    [
        ("tìm video xe dừng", "xe dừng"),
        ("tìm video xe dừng đèn đỏ", "xe dừng đèn đỏ"),
        ("tìm hộ tôi video có kiểu đang đi thì dừng đèn đỏ", "đang đi thì dừng đèn đỏ"),
        ("tìm giúp mình clip xe máy rẽ trái nhé", "xe máy rẽ trái"),
        ("tìm hộ tôi một đoạn video xe dừng nha", "xe dừng"),
        ("tìm video về ô tô dừng lại", "ô tô dừng lại"),
    ],
)
def test_casual_requests_extract_only_the_supplied_scene(message, scene):
    assert explicit_scene_query(message) == scene


@pytest.mark.parametrize("message", ["tìm video", "tìm hộ tôi video", "tìm xe", "tìm gì"])
def test_bare_requests_are_not_forced_into_drafts(message):
    assert explicit_scene_query(message) is None


@pytest.mark.parametrize(
    "edit",
    ["vào ban đêm nữa", "vào ban đêm nữa nhé", "vào ban đêm nha!", "thêm ban đêm giúp tôi"],
)
def test_politeness_is_not_a_scene_attribute(edit):
    assert edit_constraints_preserved("xe dừng đèn đỏ", edit, "xe dừng đèn đỏ vào ban đêm")
    assert not edit_constraints_preserved("xe dừng đèn đỏ", edit, "xe dừng vào ban đêm")
    assert not edit_constraints_preserved("xe dừng đèn đỏ", edit, "ô tô dừng đèn đỏ vào ban đêm")


def test_politeness_cleanup_does_not_remove_internal_scene_words():
    assert strip_query_politeness("Cửa hàng Nữa ở bên trái.") == "Cửa hàng Nữa ở bên trái."
    assert strip_query_politeness("xe dừng ban đêm nữa nhé!") == "xe dừng ban đêm!"


@pytest.mark.parametrize(
    "message,scene",
    [
        ("tìm video xe dừng", "xe dừng"),
        ("tìm video xe dừng đèn đỏ", "xe dừng đèn đỏ"),
        ("tìm hộ tôi video có kiểu đang đi thì dừng đèn đỏ", "đang đi thì dừng đèn đỏ"),
    ],
)
async def test_reported_conversations_keep_a_clean_context(monkeypatch, message, scene):
    agent = SceneSearchQAAgent()
    normal = AsyncMock(
        return_value=ModelAnswer(
            reply="Đã chọn hướng dẫn phù hợp.",
            intent="query_help",
            answer_ids=["query.draft"],
            reference_ids=["query"],
        )
    )
    monkeypatch.setattr(agent, "_call_llm", normal)
    monkeypatch.setattr(
        agent,
        "_call_query_rewriter",
        AsyncMock(return_value=QueryRewrite(decision="rewrite", text=scene + " vào ban đêm nữa")),
    )
    first = await agent.chat(ChatRequest(message=message))
    assert first.query_context.text == scene
    assert first.suggested_queries[0].text == scene
    second = await agent.chat(
        ChatRequest(message="vào ban đêm nữa", query_context=first.query_context)
    )
    assert second.fallback_reason is None
    assert second.query_context.text == scene + " vào ban đêm"
    assert second.suggested_queries[0] == second.query_context


async def test_polite_followup_does_not_hide_a_dropped_signal(monkeypatch):
    agent = SceneSearchQAAgent()
    monkeypatch.setattr(
        agent,
        "_call_query_rewriter",
        AsyncMock(return_value=QueryRewrite(decision="rewrite", text="xe dừng vào ban đêm nữa")),
    )
    previous = SuggestedQuery(text="xe dừng đèn đỏ", language="vi")
    result = await agent.chat(ChatRequest(message="vào ban đêm nữa", query_context=previous))
    assert result.fallback_reason == "query_constraints"
    assert result.query_context == previous and not result.suggested_queries
