"""Add user-owned saved datasets without modifying existing tables."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql as pg

revision = "20261211_0018"
down_revision = "20261202_0017"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "datasets",
        sa.Column("id", pg.UUID(as_uuid=True), nullable=False),
        sa.Column("owner_id", pg.UUID(as_uuid=True), nullable=False),
        sa.Column("client_reference", sa.String(64), nullable=False),
        sa.Column("title", sa.String(255), nullable=False),
        sa.Column("query_history", pg.JSONB(), nullable=False),
        sa.Column("model_version", sa.String(128), nullable=False),
        sa.Column("content_hash", sa.String(64), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("saved_at", sa.DateTime(timezone=True)),
        sa.Column("imported_at", sa.DateTime(timezone=True)),
        sa.Column("last_export_at", sa.DateTime(timezone=True)),
        sa.Column("last_exported_version", sa.Integer()),
        sa.PrimaryKeyConstraint("id", name="pk_datasets"),
        sa.ForeignKeyConstraint(["owner_id"], ["users.id"], ondelete="RESTRICT", name="fk_datasets_owner_id_users"),
        sa.UniqueConstraint("owner_id", "client_reference", name="uq_datasets_owner_id_client_reference"),
        sa.CheckConstraint("version > 0", name="version_positive"),
        sa.CheckConstraint("last_exported_version IS NULL OR (last_exported_version > 0 AND last_exported_version <= version)", name="export_version_valid"),
    )
    op.execute("CREATE INDEX ix_datasets_owner_saved ON datasets (owner_id, saved_at DESC NULLS LAST, created_at DESC, id DESC)")
    op.create_table(
        "dataset_items",
        sa.Column("id", pg.UUID(as_uuid=True), nullable=False),
        sa.Column("dataset_id", pg.UUID(as_uuid=True), nullable=False),
        sa.Column("point_id", pg.UUID(as_uuid=True), nullable=False),
        sa.Column("entity_type", sa.String(16), nullable=False),
        sa.Column("video_id", pg.UUID(as_uuid=True)),
        sa.Column("publication_id", sa.String(128)),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("start_seconds", sa.Float()),
        sa.Column("end_seconds", sa.Float()),
        sa.Column("metadata", pg.JSONB(), nullable=False),
        sa.Column("verified_snapshot", pg.JSONB(), nullable=False),
        sa.PrimaryKeyConstraint("id", name="pk_dataset_items"),
        sa.ForeignKeyConstraint(["dataset_id"], ["datasets.id"], ondelete="CASCADE", name="fk_dataset_items_dataset_id_datasets"),
        sa.UniqueConstraint("dataset_id", "point_id", name="uq_dataset_items_dataset_id_point_id"),
        sa.UniqueConstraint("dataset_id", "position", name="uq_dataset_items_dataset_id_position"),
        sa.CheckConstraint("position >= 0", name="position_nonnegative"),
        sa.CheckConstraint("entity_type IN ('chunk', 'keyframe', 'unknown')", name="entity_type_allowed"),
        sa.CheckConstraint("(start_seconds IS NULL AND end_seconds IS NULL) OR (entity_type = 'chunk' AND start_seconds IS NOT NULL AND end_seconds IS NOT NULL AND start_seconds >= 0 AND end_seconds > start_seconds)", name="interval_valid"),
    )


def downgrade():
    op.drop_table("dataset_items")
    op.drop_index("ix_datasets_owner_saved", table_name="datasets")
    op.drop_table("datasets")
