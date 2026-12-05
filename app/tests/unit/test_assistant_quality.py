"""Regressions from observed replies, plus useful guidance that must stay usable."""

from unittest.mock import AsyncMock

import pytest

from schemas.chat import ChatRequest
from services.assistant_answers import CARD_BY_ID
from services.assistant_quality import answer_quality_issue
from services.chat_agent import ModelAnswer, SceneSearchQAAgent


@pytest.mark.parametrize(
    "reply,issue",
    [
        ("Bạn mở Tìm kiếm. Bạn mở Tìm kiếm.", "repeated_sentence"),
        (
            "Hãy cho biết bạn muốn tìm cảnh nào để tôi gợi ý câu query. "
            "You can choose a suggested query to search. "
            "Hãy cho biết bạn muốn tìm cảnh nào để tôi gợi ý câu query.",
            "repeated_sentence",
        ),
        (
            "Bạn có thể chọn câu gợi ý rồi mở trang tìm kiếm để xem video " * 2,
            "repeated_span",
        ),
        ("Gợi ý cho bạn. Intent: query_help. Reference IDs: [query].", "technical_labels"),
        ('"queries": [{"text":"Xe đỏ"}]', "technical_labels"),
        ('{"reply":"Mở Tìm kiếm","intent":"guide"}', "technical_labels"),
        ("Hãy dùng cùng trình duyệt và tránh xóa dữ liệu trang.{", "technical_fragment"),
        (
            "Có thể hãy chọn câu này để thực hiện tìm kiếm. "
            "Có thể hãy dùng câu này để thực hiện tìm kiếm.",
            "near_repeated_sentence",
        ),
        ("Bạn có thể lưu khoảnh ng'améli tra cứu vào bản nháp.", "unexpected_word_fragment"),
        ("Nếu muốn thêm điều kiện áo xám, 天后青, hãy bổ sung vào mô tả.", "unexpected_script"),
        ("a" * 1401, "reply_too_long"),
        (
            "Bước thứ một này. Bước thứ hai này. Bước thứ ba này. Bước thứ tư này. "
            "Bước thứ năm này. Bước thứ sáu này. Bước thứ bảy này.",
            "too_many_sentences",
        ),
    ],
)
def test_observed_and_bounded_quality_failures(reply, issue):
    assert answer_quality_issue(reply) == issue


@pytest.mark.parametrize(
    "reply,queries,context",
    [
        ("API trả JSON. Dataset có thể xuất JSONL hoặc ZIP.", [], "Cách xuất dataset?"),
        ("Caption là một mode. Qwen dùng biểu diễn khác SigLIP.", [], "Giải thích mode."),
        (
            "Bạn có thể chọn câu gợi ý để tìm.",
            ["A pedestrian walks from left to right at night."],
            "",
        ),
        ("Dùng nguyên chữ 夜街 trên biển.", ["A sign reads 夜街."], "Tìm biển ghi 夜街"),
        ("A car drives down O'Brien Road. Don't remove the night condition.", [], ""),
        ("Tìm biển ghi l'amour.", ["A sign reads l'amour."], "Tìm biển ghi l'amour"),
        (
            "Chọn Qwen để tìm đoạn video theo mô tả. Chọn SigLIP để tìm đoạn video theo mô tả.",
            [],
            "",
        ),
        (
            "Một xe đỏ đi qua ngã tư vào ban đêm. Một xe xanh đi qua ngã tư vào ban đêm.",
            [],
            "",
        ),
        (
            "1. Đăng nhập.\n2. Mở Tìm kiếm.\n3. Nhập câu tìm.\n4. Chọn mode.\n5. Gửi query.\n6. Xem video.",
            [],
            "",
        ),
    ],
)
def test_legitimate_technical_terms_queries_and_user_text_remain_usable(reply, queries, context):
    assert answer_quality_issue(reply, queries, user_context=context) is None


def test_generated_query_gets_the_same_contamination_checks():
    assert answer_quality_issue("Chọn câu gợi ý.", ["Queries: [query]"]) == "technical_labels"
    assert answer_quality_issue("Chọn câu gợi ý.", ["Xe đỏ đi qua 天后青"]) == "unexpected_script"


@pytest.mark.parametrize(
    "reply,queries,intent",
    [
        ("Bạn mở Tìm kiếm. Bạn mở Tìm kiếm.", [], "guide"),
        ("Bạn có thể dùng gợi ý. Intent: query_help. Queries: [{", [], "guide"),
        ("Hãy dùng cùng trình duyệt và tránh xóa dữ liệu trang.{", [], "guide"),
        ("Chọn gợi ý.", [{"text": "Xe đỏ đi qua 天后青", "language": "vi"}], "query_help"),
    ],
)
async def test_bad_generated_text_becomes_guidance_without_retry_or_partial_suggestions(
    monkeypatch, reply, queries, intent
):
    model = ModelAnswer(
        reply=reply,
        intent=intent,
        reference_ids=["query"],
        answer_ids=["query.draft" if intent == "query_help" else "query.structure"],
        queries=queries,
    )
    call = AsyncMock(return_value=model)
    agent = SceneSearchQAAgent()
    monkeypatch.setattr(agent, "_call_llm", call)
    result = await agent.chat(ChatRequest(message="Gợi ý query tìm xe đỏ"), role="engineer")
    assert result.response_mode == "guide"
    assert result.fallback_reason == "answer_quality"
    assert "chưa đạt kiểm tra chất lượng" in result.notice
    assert result.reply != reply and result.suggested_queries == []
    assert result.references and result.actions
    call.assert_awaited_once()


async def test_valid_translation_is_preserved_alongside_the_original_vietnamese_scene(monkeypatch):
    model = ModelAnswer(
        reply="Bạn có thể chọn câu gợi ý để tìm.",
        intent="query_help",
        reference_ids=["query"],
        answer_ids=["query.draft"],
        queries=[{"text": "A pedestrian walks from left to right at night.", "language": "en"}],
    )
    agent = SceneSearchQAAgent()
    call = AsyncMock(return_value=model)
    monkeypatch.setattr(agent, "_call_llm", call)
    result = await agent.chat(
        ChatRequest(message="Gợi ý query người đi bộ từ trái sang phải vào ban đêm"),
        role="engineer",
    )
    assert result.response_mode == "model" and result.fallback_reason is None
    assert result.reply == CARD_BY_ID["query.draft"].text
    assert result.suggested_queries[0].text == "người đi bộ từ trái sang phải vào ban đêm"
    assert result.suggested_queries[0].language == "vi"
    assert result.suggested_queries[1:] == model.queries
    call.assert_awaited_once()
