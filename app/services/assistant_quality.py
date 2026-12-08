"""Small deterministic checks for visible defects in generated help text.

These checks reject a response; they never rewrite model statements. Passing
does not establish factual correctness or complete query relevance.
"""

from __future__ import annotations

import re
from collections.abc import Sequence
from difflib import SequenceMatcher

from services.assistant_knowledge import plain

MAX_REPLY_CHARS = 1400
MAX_REPLY_SENTENCES = 6

_WIRE_LABEL = re.compile(
    r"\bintent[\"'`]*\s*[:=]\s*[\"'`]*(?:guide|query_help|status|troubleshooting|out_of_scope)\b"
    r"|\b(?:reference[_\s-]?ids|suggested[_\s-]?queries|queries)[\"'`]*\s*[:=]\s*[\"'`]*[\[{]"
    r"|\b(?:response[_\s-]?mode|fallback[_\s-]?reason|allowed[_\s-]?reference[_\s-]?ids)\s*[:=]"
    r"|[\{,]\s*[\"'](?:reply|intent|reference_ids|queries|runtime_status)[\"']\s*:",
    re.IGNORECASE,
)
_CJK = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]")
_WORD_FRAGMENT = re.compile(r"\b[a-zđ]{1,3}['’][^\W\d_]{3,}\b")
_MEANING_TOKENS = {
    "qwen",
    "siglip",
    "caption",
    "rrf",
    "khong",
    "not",
    "no",
    "without",
    "trai",
    "phai",
    "left",
    "right",
    "ngay",
    "dem",
    "night",
    "day",
    "do",
    "xanh",
    "vang",
    "trang",
    "den",
    "red",
    "blue",
    "green",
    "yellow",
    "white",
    "black",
    "sedan",
    "car",
    "truck",
    "bus",
    "people",
    "person",
    "pedestrian",
    "engineer",
    "admin",
}


def _words(text: str) -> list[str]:
    return re.findall(r"[^\W_]+", plain(text))


def _sentences(text: str) -> list[list[str]]:
    parts = re.split(r"(?<=[.!?。！？])\s+|[\r\n]+", text)
    return [words for part in parts if (words := _words(re.sub(r"^\s*\d+[.)]\s*", "", part)))]


def _text_issue(text: str, allowed_characters: set[str], user_context: str) -> str | None:
    if _WIRE_LABEL.search(text):
        return "technical_labels"
    # A valid JSON envelope can still contain an unfinished JSON fragment in reply.
    if re.search(r"[.!?]\s*[\[{]\s*$", text):
        return "technical_fragment"
    if set(_CJK.findall(text)) - allowed_characters:
        return "unexpected_script"
    context = plain(user_context.replace("’", "'"))
    if any(
        plain(m.group().replace("’", "'")) not in context for m in _WORD_FRAGMENT.finditer(text)
    ):
        return "unexpected_word_fragment"
    seen_sentences = set()
    prior_sentences = []
    sentences = _sentences(text)
    for words in sentences:
        sentence = tuple(words)
        if len(words) >= 4:
            if sentence in seen_sentences:
                return "repeated_sentence"
            seen_sentences.add(sentence)
        if len(words) >= 6:
            anchors = {w for w in words if w in _MEANING_TOKENS or w.isdigit()}
            for previous in prior_sentences:
                previous_anchors = {w for w in previous if w in _MEANING_TOKENS or w.isdigit()}
                if (
                    anchors == previous_anchors
                    and SequenceMatcher(None, previous, words, autojunk=False).ratio() >= 0.9
                ):
                    return "near_repeated_sentence"
            prior_sentences.append(words)
    # Also catch loops without punctuation; require a long, non-overlapping span.
    width = 12
    for words in sentences:
        seen_spans = {}
        for index in range(len(words) - width + 1):
            span = tuple(words[index : index + width])
            if span in seen_spans and index - seen_spans[span] >= width:
                return "repeated_span"
            seen_spans.setdefault(span, index)
    return None


def answer_quality_issue(
    reply: str, queries: Sequence[str] = (), *, user_context: str = ""
) -> str | None:
    """Allow English query examples and scripts explicitly present in user input."""
    allowed_characters = set(_CJK.findall(user_context))
    for text in [reply, *queries]:
        issue = _text_issue(text, allowed_characters, user_context)
        if issue:
            return issue
    if len(reply) > MAX_REPLY_CHARS:
        return "reply_too_long"
    if len(_sentences(reply)) > MAX_REPLY_SENTENCES:
        return "too_many_sentences"
    return None
