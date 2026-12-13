"""Query constraints and observation-scoped verification returned by Agent Search."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class Condition(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    kind: Literal["present", "absent", "count", "spatial", "temporal", "unresolved"]
    concept: str = Field(min_length=1, max_length=160)
    minimum_count: int | None = Field(default=None, ge=1, le=100)
    scope: Literal["instant", "chunk"] = "instant"


class QueryPlan(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    retrieval_query: str = Field(min_length=1, max_length=1000)
    conditions: list[Condition] = Field(min_length=1, max_length=16)


class ConditionEvidence(BaseModel):
    condition: Condition
    status: Literal["supported", "contradicted", "unknown"]
    frame_indices: list[int] = Field(default_factory=list)
    timestamps_ms: list[int] = Field(default_factory=list)
    evidence_text: str | None = None


class ChunkEvidence(BaseModel):
    status: Literal["supported", "contradicted", "unknown"]
    timestamp_ms: int | None = None
    frame_index: int | None = None
    conditions: list[ConditionEvidence]
