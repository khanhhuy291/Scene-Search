"""Bounded persistence input; client snapshots never authorize media access."""

import json
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, StringConstraints, model_validator

ShortText = Annotated[str, StringConstraints(max_length=128)]
Query = Annotated[str, StringConstraints(max_length=2000)]


class DatasetListQuery(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=10, ge=1, le=100)
    q: str = Field(default="", max_length=2000, pattern=r"^[^\x00]*$")
    saved_from: AwareDatetime | None = None
    saved_before: AwareDatetime | None = None
    sort: Literal["saved_desc", "saved_asc", "moments_desc", "moments_asc"] = "saved_desc"

    @model_validator(mode="after")
    def saved_range(self):
        if self.saved_from and self.saved_before and self.saved_from >= self.saved_before:
            raise ValueError("Save range end must be after its start")
        return self


class Snapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    originalStartSeconds: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    originalEndSeconds: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    description: str = Field(default="", max_length=16000)
    timestamp: str = Field(default="", max_length=128)
    query: Query = ""
    weather: ShortText | None = None
    timeOfDay: ShortText | None = None
    sceneType: ShortText | None = None
    objects: list[ShortText] = Field(default_factory=list, max_length=100)
    confirmed: list[ShortText] = Field(default_factory=list, max_length=100)
    denied: list[ShortText] = Field(default_factory=list, max_length=100)
    requiredConcepts: list[ShortText] = Field(default_factory=list, max_length=100)
    excludedConcepts: list[ShortText] = Field(default_factory=list, max_length=100)
    keyframesMatched: int | None = Field(default=None, ge=0, le=1000000)
    addedAt: AwareDatetime | None = None


class VerifiedSnapshot(BaseModel):
    model_config = ConfigDict(extra="forbid")

    caption: str | None = Field(default=None, max_length=16000)
    caption_source: ShortText | None = None
    scene_type: ShortText | None = None
    weather: ShortText | None = None
    time_of_day: ShortText | None = None
    objects: list[ShortText] = Field(default_factory=list, max_length=100)
    semantic_scene_id: UUID | None = None
    keyframe_id: UUID | None = None
    timestamp_ms: int | None = Field(default=None, ge=0)
    frame_index: int | None = Field(default=None, ge=0)


class SavedItemInput(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)

    point_id: UUID
    entity_type: Literal["chunk", "keyframe", "unknown"] = "unknown"
    video_id: UUID | None = None
    start_seconds: float | None = Field(default=None, ge=0)
    end_seconds: float | None = Field(default=None, ge=0)
    metadata: Snapshot = Field(default_factory=Snapshot)

    @model_validator(mode="after")
    def interval(self):
        start, end = self.start_seconds, self.end_seconds
        if self.entity_type == "keyframe" and (start is not None or end is not None):
            raise ValueError("A keyframe has no clip interval")
        if (start is None) != (end is None) or start is not None and end <= start:
            raise ValueError("Provide a complete, positive interval")
        return self


class DatasetContent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query_history: list[Query] = Field(default_factory=list, max_length=200)
    model_version: str = Field(default="", max_length=128)
    items: list[SavedItemInput] = Field(min_length=1, max_length=200)

    @model_validator(mode="after")
    def bounded(self):
        identifiers = [item.point_id for item in self.items]
        if len(set(identifiers)) != len(identifiers):
            raise ValueError("Duplicate selection identity")
        if len(json.dumps(self.model_dump(mode="json"), ensure_ascii=False).encode()) > 512 * 1024:
            raise ValueError("Dataset exceeds 512 KiB")
        return self


class DatasetCreate(DatasetContent):
    client_reference: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class DatasetUpdate(DatasetContent):
    version: int = Field(ge=1)


class DatasetImport(DatasetCreate):
    legacy_owner_id: UUID
    created_at: AwareDatetime | None = None
    saved_at: AwareDatetime | None = None
    last_export_at: AwareDatetime | None = None
    status: Literal["ready", "exported"] = "ready"

    @model_validator(mode="after")
    def historical_times(self):
        from datetime import UTC, timedelta

        ceiling = datetime.now(UTC) + timedelta(minutes=5)
        for value in (self.created_at, self.saved_at, self.last_export_at):
            if value and value > ceiling:
                raise ValueError("Historical timestamp is in the future")
        if self.created_at and self.saved_at and self.saved_at < self.created_at:
            raise ValueError("Save precedes creation")
        return self


class SavedExportOptions(BaseModel):
    model_config = ConfigDict(extra="forbid")

    format: Literal["jsonl", "zip"] = "zip"
    include_keyframes: bool = True
    video_mode: Literal["none", "clips", "full"] = "none"


class DatasetSummary(BaseModel):
    id: UUID
    primary_query: str | None
    query_count: int
    status: Literal["ready", "exported"]
    version: int
    created_at: datetime
    updated_at: datetime
    saved_at: datetime | None
    imported_at: datetime | None
    last_export_at: datetime | None
    item_count: int
    video_count: int


class DatasetPage(BaseModel):
    items: list[DatasetSummary]
    total: int
    page: int
    page_size: int


class SavedItemDetail(SavedItemInput):
    publication_id: str | None
    verified_snapshot: VerifiedSnapshot
    available: bool = False
    thumbnail: str | None = None
    preview_url: str | None = None


class DatasetDetail(DatasetSummary):
    client_reference: str
    query_history: list[str]
    model_version: str
    items: list[SavedItemDetail]
    source_error: str | None = None
