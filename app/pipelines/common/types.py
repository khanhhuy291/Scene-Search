"""Typed values passed between ingestion stages."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any, Literal

if TYPE_CHECKING:
    from PIL.Image import Image

PrivacyStatus = Literal["pending", "verified", "failed"]


@dataclass
class DecodedFrameRecord:
    timestamp_ms: int
    frame_index: int
    decoded_frame: Any
    rotation_ccw: int
    metadata: dict[str, Any] = field(default_factory=dict)
    covers_end_ms: int | None = None

    def close(self) -> None:
        self.decoded_frame = None


@dataclass
class FrameRecord:
    timestamp_ms: int
    frame_index: int
    image: Image
    metadata: dict[str, Any] = field(default_factory=dict)
    privacy_status: PrivacyStatus = "pending"
    covers_end_ms: int | None = None
    embedding: list[float] | None = None
    qwen_embedding: list[float] | None = None
    display_image: Image | None = None

    def close(self) -> None:
        self.image.close()
        if self.display_image is not None and self.display_image is not self.image:
            self.display_image.close()


@dataclass
class SemanticScene:
    scene_id: str
    video_id: str
    start_ms: int
    end_ms: int
    frames: tuple[FrameRecord, ...]
    boundary_reason: str
    boundary_score: float | None = None


@dataclass(frozen=True)
class SceneBoundary:
    frame_offset: int
    score: float
    raw_score: float | None = None
    threshold: float | None = None


@dataclass
class SceneRecord:
    scene_id: str
    video_id: str
    start_ms: int
    end_ms: int
    keyframes: list[FrameRecord]
    metadata: dict[str, Any] = field(default_factory=dict)
    thumbnail_key: str | None = None
    preview_key: str | None = None
    privacy_status: PrivacyStatus = "pending"
    siglip_sum: list[float] | None = None
    representative_frame: FrameRecord | None = None
    vlm_candidates: list[FrameRecord] = field(default_factory=list)


@dataclass(frozen=True)
class EmbeddingRecord:
    scene_id: str
    vector: list[float] | dict[str, list[float]]
    model: str
    version: str


@dataclass
class KeyframeRecord:
    keyframe_id: str
    video_id: str
    semantic_scene_id: str
    frame_index: int
    timestamp_ms: int
    thumbnail_key: str


__all__ = [
    "DecodedFrameRecord",
    "KeyframeRecord",
    "EmbeddingRecord",
    "FrameRecord",
    "PrivacyStatus",
    "SceneRecord",
    "SceneBoundary",
    "SemanticScene",
]
