"""Contracts for the read-only SceneSearch help assistant."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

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


SceneAnalysisMode = Literal["quick", "motion"]
ConditionStatus = Literal["supported", "contradicted", "unconfirmed"]


class SceneChatRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    scene_id: UUID
    # An explicit opt-in is required on each request that sends images outside the app.
    analyze_images: bool = False
    allow_gemini_fallback: bool = False
    analysis_mode: SceneAnalysisMode = "quick"
    check_query: bool = False
    question: str | None = Field(default=None, max_length=2000)

    @model_validator(mode="after")
    def require_query_for_check(self) -> "SceneChatRequest":
        if self.check_query and (not self.analyze_images or not self.question):
            raise ValueError("Checking a scene requires a query and consent to analyze images")
        return self


class SceneQueryCondition(BaseModel):
    condition: str
    status: ConditionStatus
    observation: str | None = None
    evidence_seconds: list[float] = Field(default_factory=list)


class SceneQueryCheck(BaseModel):
    verdict: ConditionStatus
    conditions: list[SceneQueryCondition]


class SceneChatResponse(BaseModel):
    scene_id: UUID
    video_id: UUID
    start_s: float
    end_s: float
    caption: str | None = None
    weather: str | None = None
    time_of_day: str | None = None
    objects: list[str] = Field(default_factory=list)
    thumbnail_url: str | None = None
    playback_url: str | None = None
    status: Literal[
        "metadata",
        "analyzed",
        "no_frames",
        "insufficient_evidence",
        "unavailable",
        "busy",
        "rate_limited",
    ]
    analysis_mode: SceneAnalysisMode | None = None
    failure_reason: (
        Literal[
            "not_configured",
            "provider_auth",
            "provider_unavailable",
            "provider_rejected",
            "timeout",
        ]
        | None
    ) = None
    answer: str | None = None
    uncertain: bool = False
    frame_count: int = 0
    evidence_seconds: list[float] = Field(default_factory=list)
    query_check: SceneQueryCheck | None = None
    gemini_fallback_enabled: bool = False
    analysis_provider: Literal["nvidia", "gemini"] | None = None
