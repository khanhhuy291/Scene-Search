"""Contracts for the read-only SceneSearch help assistant."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ChatFallbackReason = Literal[
    "unconfigured",
    "busy",
    "timeout",
    "rate_limit",
    "upstream_error",
    "authentication",
    "invalid_format",
    "unverified_references",
    "query_constraints",
    "unsafe_claim",
    "answer_quality",
    "unavailable",
]


class ChatMessage(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=3000)


class ChatRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    message: str = Field(min_length=1, max_length=2000)
    history: list[ChatMessage] = Field(default_factory=list, max_length=8)
    # Draft text only; client-supplied context never grants access or a role.
    query_context: "SuggestedQuery | None" = None
    # Compatibility for older clients; this assistant does not inspect images.
    limit: int = Field(default=5, ge=1, le=10, exclude=True)


class SuggestedQuery(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    text: str = Field(min_length=1, max_length=1000)
    language: Literal["vi", "en"]


class ChatAction(BaseModel):
    label: str
    href: Literal["/auth", "/search", "/datasets/draft", "/datasets", "/ingest", "/admin"]


class HelpReference(BaseModel):
    id: str
    title: str


class RuntimeStatus(BaseModel):
    published_videos: int | None = None
    pending_tasks: int | None = None
    embedding_state: str | None = None
    checked_at: str
    unavailable: list[str] = Field(default_factory=list)


class ChatResponse(BaseModel):
    reply: str
    reply_source: Literal["reviewed", "runtime", "clarification"] = "reviewed"
    answer_ids: list[str] = Field(default_factory=list)
    intent: Literal["guide", "query_help", "status", "troubleshooting", "out_of_scope"] = "guide"
    suggested_queries: list[SuggestedQuery] = Field(default_factory=list)
    query_context: SuggestedQuery | None = None
    actions: list[ChatAction] = Field(default_factory=list)
    references: list[HelpReference] = Field(default_factory=list)
    runtime_status: RuntimeStatus | None = None
    response_mode: Literal["model", "guide"] = "guide"
    notice: str | None = None
    fallback_reason: ChatFallbackReason | None = None
    sources: list = Field(default_factory=list)
