"""Question-specific answers, evidence provenance and limits of generated drafts."""

from unittest.mock import AsyncMock

import pytest

from schemas.chat import ChatRequest, RuntimeStatus
from services import chat_agent
from services.assistant_answers import CARD_BY_ID, primary_answer, select_answer_cards
from services.chat_agent import (
    ModelAnswer,
    SceneSearchQAAgent,
    completion_options,
    constraints_preserved,
    explicit_scene_query,
)


@pytest.mark.parametrize(
    "question,expected",
    [
        ("SceneSearch giúp tôi làm gì?", "overview.features"),
        ("Tôi đổi tên dataset ở đâu?", "datasets.title"),
        ("Dataset có đồng bộ sang máy khác không?", "datasets.storage"),
        ("Qwen khác SigLIP thế nào?", "modes.compare"),
        ("Mode caption là gì?", "modes.caption"),
        ("Điểm trên card có phải xác suất đúng không?", "search.score"),
        ("NVIDIA báo 429 nghĩa là gì?", "latency.429"),
        ("Gọi API ở đâu?", "assistant.api"),
    ],
)
def test_focused_retrieval_has_the_answer_for_the_actual_question(question, expected):
    cards = select_answer_cards(question)
    assert primary_answer(cards).id == expected
    assert len({card.id for card in cards}) == len(cards)


def test_followup_can_retrieve_the_relevant_facts_without_changing_the_subject():
    cards = select_answer_cards("Vậy có đồng bộ sang máy khác không?", ["Tôi lưu dataset thế nào?"])
    assert cards[0].id == "datasets.storage"
    assert select_answer_cards("Cái đó là sao?")[0].id == "clarify.topic"


@pytest.mark.parametrize(
    "question,card_id",
    [
        ("SceneSearch giúp tôi làm gì?", "overview.features"),
        ("Tôi đổi tên dataset ở đâu?", "datasets.title"),
        ("Qwen khác SigLIP thế nào?", "modes.compare"),
    ],
)
async def test_model_cannot_add_claims_or_awkward_words_to_the_displayed_explanation(
    monkeypatch, question, card_id
):
    card = CARD_BY_ID[card_id]
    plan = ModelAnswer(
        reply="Manager có thể làm mọi việc; thêm smog và màu xanh.",
        intent="guide",
        answer_ids=[card.id],
        reference_ids=[card.topic],
        queries=[],
    )
    agent = SceneSearchQAAgent()
    call = AsyncMock(return_value=plan)
    monkeypatch.setattr(agent, "_call_llm", call)
    result = await agent.chat(ChatRequest(message=question))
    assert result.response_mode == "model" and result.reply_source == "reviewed"
    assert result.reply == card.text
    assert "Manager" not in result.reply and "smog" not in result.reply
    assert {r.id for r in result.references} == {card.topic}
    call.assert_awaited_once()


async def test_answer_and_citation_with_inconsistent_topics_are_not_rendered(monkeypatch):
    agent = SceneSearchQAAgent()
    monkeypatch.setattr(
        agent,
        "_call_llm",
        AsyncMock(
            return_value=ModelAnswer(
                reply="Đã chọn hướng dẫn phù hợp.",
                intent="guide",
                reference_ids=["overview"],
                answer_ids=["datasets.export"],
                queries=[],
            )
        ),
    )
    result = await agent.chat(ChatRequest(message="SceneSearch giúp tôi làm gì?"))
    assert result.fallback_reason == "unverified_references"
    assert result.reply == CARD_BY_ID["overview.features"].text


def test_model_can_choose_the_right_fact_even_when_wording_has_no_keyword_match():
    cards = select_answer_cards("Mở web ở laptop khác thì những tập đã lưu có theo sang không?")
    assert "datasets.storage" in {card.id for card in cards}
    assert cards[0].id == "clarify.topic"


async def test_two_explicit_questions_render_only_the_two_selected_facts(monkeypatch):
    agent = SceneSearchQAAgent()
    monkeypatch.setattr(
        agent,
        "_call_llm",
        AsyncMock(
            return_value=ModelAnswer(
                reply="Đã chọn hướng dẫn phù hợp.",
                intent="guide",
                reference_ids=["datasets"],
                answer_ids=["datasets.title", "datasets.export"],
                queries=[],
            )
        ),
    )
    result = await agent.chat(
        ChatRequest(message="Tên dataset được đặt thế nào và xuất JSONL ở đâu?")
    )
    assert (
        result.reply
        == CARD_BY_ID["datasets.title"].text + "\n\n" + CARD_BY_ID["datasets.export"].text
    )
    assert result.answer_ids == ["datasets.title", "datasets.export"]


async def test_ambiguous_question_gets_one_clarification_instead_of_fabricated_advice(monkeypatch):
    agent = SceneSearchQAAgent()
    monkeypatch.setattr(
        agent,
        "_call_llm",
        AsyncMock(
            return_value=ModelAnswer(
                reply="Đã chọn hướng dẫn phù hợp.",
                intent="guide",
                reference_ids=["overview"],
                answer_ids=["clarify.topic"],
                queries=[],
            )
        ),
    )
    result = await agent.chat(ChatRequest(message="Cái đó là sao?"))
    assert result.reply == CARD_BY_ID["clarify.topic"].text
    assert result.reply_source == "clarification" and not result.suggested_queries


async def test_deictic_question_without_history_needs_no_external_guess(monkeypatch):
    agent = SceneSearchQAAgent()
    call = AsyncMock()
    monkeypatch.setattr(agent, "_call_llm", call)
    result = await agent.chat(ChatRequest(message="Cái đó là sao?"))
    assert result.answer_ids == ["clarify.topic"]
    assert result.reply_source == "clarification" and result.intent == "guide"
    call.assert_not_awaited()


@pytest.mark.parametrize(
    "question,role,fragment",
    [
        ("Hiện tại có bao nhiêu video?", "engineer", "17 video"),
        ("Embedding sẵn sàng chưa?", "engineer", "Embedding sẵn sàng"),
        ("Có bao nhiêu tác vụ đang chờ?", "admin", "3 tác vụ"),
        ("Có bao nhiêu tác vụ đang chờ?", "engineer", "Chỉ admin"),
    ],
)
async def test_live_facts_are_rendered_without_asking_model_to_invent_numbers(
    monkeypatch, question, role, fragment
):
    state = RuntimeStatus(
        published_videos=17,
        pending_tasks=3 if role == "admin" else None,
        embedding_state="ready",
        checked_at="2026-12-03T00:00:00Z",
    )
    monkeypatch.setattr(chat_agent, "read_runtime_status", AsyncMock(return_value=state))
    agent = SceneSearchQAAgent()
    call = AsyncMock()
    monkeypatch.setattr(agent, "_call_llm", call)
    result = await agent.chat(ChatRequest(message=question), role=role)
    assert fragment in result.reply and result.reply_source == "runtime"
    assert result.runtime_status == state
    call.assert_not_awaited()


@pytest.mark.parametrize(
    "candidate",
    [
        "A blue pedestrian walks from left to right at night.",
        "A pedestrian walks from left to right at night in smog.",
        "Two pedestrians walk from left to right at night.",
        "A car walks from left to right at night.",
    ],
)
def test_query_draft_cannot_add_recognised_conditions_not_requested(candidate):
    assert not constraints_preserved("Người đi bộ từ trái sang phải vào ban đêm", candidate)


def test_query_draft_cannot_add_a_direction_or_time_of_day():
    assert not constraints_preserved("Tìm người đi bộ", "A pedestrian walks from left to right")
    assert not constraints_preserved("Tìm người đi bộ", "A pedestrian walks at night")


def test_explicit_details_are_preserved_across_languages():
    assert constraints_preserved(
        "Hai ô tô đỏ đi qua ngã tư trong mưa",
        "Two red cars pass through an intersection in the rain",
    )


def test_wire_schema_limits_model_to_offered_answer_ids_and_fixed_acknowledgement():
    options = completion_options(
        "nvidia/nemotron-3.5-super-vl-120b-a12b", 0.2, ["datasets.title", "clarify.topic"]
    )
    fields = options["response_format"]["json_schema"]["schema"]["properties"]
    assert fields["answer_ids"]["items"]["enum"] == ["datasets.title", "clarify.topic"]
    assert fields["reply"]["enum"] == ["Đã chọn hướng dẫn phù hợp."]


async def test_single_question_does_not_include_a_second_unrequested_workflow(monkeypatch):
    agent = SceneSearchQAAgent()
    monkeypatch.setattr(
        agent,
        "_call_llm",
        AsyncMock(
            return_value=ModelAnswer(
                reply="Đã chọn hướng dẫn phù hợp.",
                intent="guide",
                reference_ids=["datasets"],
                answer_ids=["datasets.title", "datasets.steps"],
            )
        ),
    )
    result = await agent.chat(
        ChatRequest(message="Có chỗ sửa tên bộ dữ liệu do mình vừa lưu không?")
    )
    assert result.answer_ids == ["datasets.title"]
    assert result.reply == CARD_BY_ID["datasets.title"].text


@pytest.mark.parametrize("question", ["Viết query thế nào?", "Gợi ý query tìm xe đỏ"])
def test_generic_or_short_requests_are_not_treated_as_complete_scenes(question):
    assert explicit_scene_query(question) is None


@pytest.mark.parametrize("bad_references", [False, True])
async def test_supplied_scene_is_preserved_without_masking_invalid_model_references(
    monkeypatch, bad_references
):
    question = "Giúp tôi viết query tìm người đi bộ từ trái sang phải vào ban đêm."
    agent = SceneSearchQAAgent()
    monkeypatch.setattr(
        agent,
        "_call_llm",
        AsyncMock(
            return_value=ModelAnswer(
                reply="Đã chọn hướng dẫn phù hợp.",
                intent="query_help",
                reference_ids=["invented" if bad_references else "query"],
                answer_ids=["query.draft"],
                queries=[],
            )
        ),
    )
    result = await agent.chat(ChatRequest(message=question))
    if bad_references:
        assert result.fallback_reason == "unverified_references"
        assert not result.suggested_queries
    else:
        assert result.fallback_reason is None
        assert result.answer_ids == ["query.draft"]
        assert result.suggested_queries[0].text == "người đi bộ từ trái sang phải vào ban đêm."
        assert result.suggested_queries[0].language == "vi"
