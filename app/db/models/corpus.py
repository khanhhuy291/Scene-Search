"""Videos and the active semantic-scene, retrieval-chunk and indexed-keyframe graph."""

from __future__ import annotations

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from db.models.base import Base, UUIDPrimaryKeyMixin


class Video(UUIDPrimaryKeyMixin, Base):
    """One source video and its active derived representation."""

    __tablename__ = "videos"

    # Content hash of the source bytes. The unique constraint is what makes
    # ingestion idempotent: re-submitting identical content is a no-op.
    checksum: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    dataset: Mapped[str] = mapped_column(String(64), nullable=False)
    external_id: Mapped[str | None] = mapped_column(String(255), nullable=True)

    # Restricted bucket. No presigned URL is ever issued for this key (ADR-0003).
    raw_object_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Derived bucket. The anonymized clip, and the only video the API serves.
    preview_object_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    # Fail closed, so a clip whose
    # anonymization did not complete is never playable (ADR-0003).
    preview_blurred: Mapped[bool] = mapped_column(Boolean, nullable=False, server_default="true")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    ingested_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ingestion_status: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="pending"
    )
    ingestion_fingerprint: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ingestion_run_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    active_ingestion_run_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    ingestion_snapshot: Mapped[dict[str, Any] | None] = mapped_column(JSONB, nullable=True)

    __table_args__ = (
        CheckConstraint(
            "ingestion_status IN ('pending', 'processing', 'indexed', 'failed', 'deleting')",
            name="ingestion_status_allowed",
        ),
    )


class Segment(UUIDPrimaryKeyMixin, Base):
    """A retrieval chunk within one semantic scene."""

    __tablename__ = "segments"

    video_id: Mapped[UUID] = mapped_column(
        ForeignKey("videos.id", ondelete="CASCADE"), nullable=False
    )
    segment_index: Mapped[int] = mapped_column(Integer, nullable=False)
    ts_start_s: Mapped[float] = mapped_column(Float, nullable=False)
    ts_end_s: Mapped[float] = mapped_column(Float, nullable=False)
    privacy_status: Mapped[str] = mapped_column(
        String(16), nullable=False, server_default="pending"
    )
    semantic_scene_id: Mapped[UUID] = mapped_column(
        ForeignKey("semantic_scenes.id", ondelete="CASCADE"), nullable=False, index=True
    )

    __table_args__ = (
        UniqueConstraint("video_id", "segment_index", name="uq_segments_video_id_segment_index"),
        Index("ix_segments_video_id_ts_start_s", "video_id", "ts_start_s"),
        CheckConstraint("ts_end_s >= ts_start_s", name="timestamps_ordered"),
        CheckConstraint("segment_index >= 0", name="segment_index_non_negative"),
        CheckConstraint(
            "privacy_status IN ('pending', 'verified', 'failed')", name="privacy_status"
        ),
    )


class SemanticScene(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "semantic_scenes"

    video_id: Mapped[UUID] = mapped_column(
        ForeignKey("videos.id", ondelete="CASCADE"), nullable=False
    )
    scene_index: Mapped[int] = mapped_column(Integer, nullable=False)
    ts_start_s: Mapped[float] = mapped_column(Float, nullable=False)
    ts_end_s: Mapped[float] = mapped_column(Float, nullable=False)

    __table_args__ = (
        UniqueConstraint("video_id", "scene_index", name="uq_semantic_scenes_video_index"),
        CheckConstraint("ts_end_s > ts_start_s AND ts_start_s >= 0", name="timestamps_ordered"),
        CheckConstraint("scene_index >= 0", name="scene_index_non_negative"),
    )


class SceneKeyframe(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "scene_keyframes"

    video_id: Mapped[UUID] = mapped_column(
        ForeignKey("videos.id", ondelete="CASCADE"), nullable=False
    )
    semantic_scene_id: Mapped[UUID] = mapped_column(
        ForeignKey("semantic_scenes.id", ondelete="CASCADE"), nullable=False, index=True
    )
    frame_index: Mapped[int] = mapped_column(Integer, nullable=False)
    timestamp_ms: Mapped[int] = mapped_column(BigInteger, nullable=False)
    thumbnail_object_key: Mapped[str] = mapped_column(Text, nullable=False)
    privacy_status: Mapped[str] = mapped_column(String(16), nullable=False)

    __table_args__ = (
        UniqueConstraint("video_id", "frame_index", name="uq_scene_keyframes_video_frame"),
        CheckConstraint(
            "timestamp_ms >= 0 AND frame_index >= 0", name="frame_reference_non_negative"
        ),
        CheckConstraint("privacy_status = 'verified'", name="privacy_verified"),
    )


class SceneChunkKeyframe(Base):
    __tablename__ = "scene_chunk_keyframes"

    segment_id: Mapped[UUID] = mapped_column(
        ForeignKey("segments.id", ondelete="CASCADE"), primary_key=True
    )
    keyframe_id: Mapped[UUID] = mapped_column(
        ForeignKey("scene_keyframes.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    is_representative: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)


__all__ = [
    "SceneChunkKeyframe",
    "SceneKeyframe",
    "Segment",
    "SemanticScene",
    "Video",
]
