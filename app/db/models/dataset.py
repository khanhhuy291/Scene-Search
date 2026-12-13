"""User-owned saved datasets, independent of source publication lifetimes."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from db.models.base import Base, TimestampMixin, UUIDPrimaryKeyMixin


class Dataset(UUIDPrimaryKeyMixin, TimestampMixin, Base):
    __tablename__ = "datasets"

    owner_id: Mapped[UUID] = mapped_column(ForeignKey("users.id", ondelete="RESTRICT"))
    client_reference: Mapped[str] = mapped_column(String(64))
    query_history: Mapped[list] = mapped_column(JSONB)
    model_version: Mapped[str] = mapped_column(String(128))
    content_hash: Mapped[str] = mapped_column(String(64))
    version: Mapped[int] = mapped_column(Integer, default=1)
    saved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    imported_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_export_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_exported_version: Mapped[int | None] = mapped_column(Integer)

    __table_args__ = (
        UniqueConstraint("owner_id", "client_reference"),
        CheckConstraint("version > 0", name="version_positive"),
        CheckConstraint(
            "last_exported_version IS NULL OR (last_exported_version > 0 AND last_exported_version <= version)",
            name="export_version_valid",
        ),
        Index(
            "ix_datasets_owner_saved",
            "owner_id",
            saved_at.desc().nulls_last(),
            text("created_at DESC"),
            text("id DESC"),
        ),
    )


class DatasetItem(UUIDPrimaryKeyMixin, Base):
    __tablename__ = "dataset_items"

    dataset_id: Mapped[UUID] = mapped_column(ForeignKey("datasets.id", ondelete="CASCADE"))
    point_id: Mapped[UUID] = mapped_column()
    entity_type: Mapped[str] = mapped_column(String(16))
    video_id: Mapped[UUID | None] = mapped_column()
    publication_id: Mapped[str | None] = mapped_column(String(128))
    position: Mapped[int] = mapped_column(Integer)
    start_seconds: Mapped[float | None] = mapped_column()
    end_seconds: Mapped[float | None] = mapped_column()
    snapshot: Mapped[dict] = mapped_column("metadata", JSONB)
    verified_snapshot: Mapped[dict] = mapped_column(JSONB)

    __table_args__ = (
        UniqueConstraint("dataset_id", "point_id"),
        UniqueConstraint("dataset_id", "position"),
        CheckConstraint("position >= 0", name="position_nonnegative"),
        CheckConstraint(
            "entity_type IN ('chunk', 'keyframe', 'unknown')", name="entity_type_allowed"
        ),
        CheckConstraint(
            "(start_seconds IS NULL AND end_seconds IS NULL) OR (entity_type = 'chunk' AND start_seconds IS NOT NULL AND end_seconds IS NOT NULL AND start_seconds >= 0 AND end_seconds > start_seconds)",
            name="interval_valid",
        ),
    )
