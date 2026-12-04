"""Remove retired frame ingestion tables and bind review to current retrieval targets."""

import sqlalchemy as sa
from alembic import op

revision = "20261201_0014"
down_revision = "20261127_0013"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Dropping populated legacy evidence must be an explicit operational reset,
    # never an implicit side effect of an application startup migration.
    connection = op.get_bind()
    for table in (
        "frames",
        "frame_objects",
        "frame_attributes",
        "behavior_events",
        "review_decisions",
    ):
        if connection.scalar(sa.text(f'SELECT EXISTS (SELECT 1 FROM "{table}" LIMIT 1)')):
            raise RuntimeError(f"Clear retired business data before migration: {table}")
    with op.batch_alter_table("review_decisions") as batch:
        batch.drop_constraint("fk_review_decisions_frame_id_frames", type_="foreignkey")
        batch.drop_constraint("uq_review_decisions_session_id_frame_id", type_="unique")
        batch.drop_column("frame_id")
        batch.add_column(sa.Column("segment_id", sa.Uuid(), nullable=True))
        batch.add_column(sa.Column("keyframe_id", sa.Uuid(), nullable=True))
        batch.create_foreign_key(
            "fk_review_decisions_segment_id_segments",
            "segments",
            ["segment_id"],
            ["id"],
            ondelete="CASCADE",
        )
        batch.create_foreign_key(
            "fk_review_decisions_keyframe_id_scene_keyframes",
            "scene_keyframes",
            ["keyframe_id"],
            ["id"],
            ondelete="CASCADE",
        )
        batch.create_unique_constraint(
            "uq_review_decisions_session_segment", ["session_id", "segment_id"]
        )
        batch.create_unique_constraint(
            "uq_review_decisions_session_keyframe", ["session_id", "keyframe_id"]
        )
        batch.create_check_constraint(
            "one_review_target",
            "(segment_id IS NOT NULL AND keyframe_id IS NULL) OR (segment_id IS NULL AND keyframe_id IS NOT NULL)",
        )
    op.drop_constraint("fk_segments_keyframe_id_frames", "segments", type_="foreignkey")
    op.drop_column("segments", "keyframe_id")
    for table in ("frame_objects", "frame_attributes", "behavior_events", "frames"):
        op.drop_table(table)


def downgrade() -> None:
    raise RuntimeError("The retired ingestion schema has no data-preserving downgrade")
