"""Versioned contracts for publication-backed downloads and dataset exports."""

from __future__ import annotations

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field


class DatasetExportItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    point_id: UUID
    query: str | None = Field(default=None, max_length=2000)


class DatasetExportRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dataset_id: str = Field(min_length=1, max_length=64)
    title: str = Field(default="dataset", max_length=255)
    format: Literal["jsonl", "zip"] = "zip"
    include_keyframes: bool = True
    video_mode: Literal["none", "clips", "full"] = "none"
    items: list[DatasetExportItem] = Field(min_length=1, max_length=200)


class MediaDownloadRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    point_id: UUID
    kind: Literal["clip", "full", "keyframe"]


class ExportSummary(BaseModel):
    requested_items: int
    completed_items: int = 0
    partial_items: int = 0
    missing_items: int = 0
    media_files: int = 0
    duplicate_items: int = 0


class ExportIssue(BaseModel):
    point_id: str
    content: Literal["item", "keyframe", "clip", "full"]
    reason: str


class ExportResult(BaseModel):
    status: Literal["completed", "partial", "failed"]
    summary: ExportSummary
    issues: list[ExportIssue] = Field(default_factory=list)
    download_id: str | None = None
    expires_at: float | None = None
