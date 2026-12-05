"""Keep one published graph and video-level identity and playback."""

import sqlalchemy as sa
from alembic import op

revision = "20261202_0016"
down_revision = "20261202_0015"
branch_labels = None
depends_on = None


def upgrade() -> None:
    connection = op.get_bind()
    op.execute("SET LOCAL lock_timeout = '10s'")
    op.execute(
        "LOCK TABLE videos, semantic_scenes, segments, scene_keyframes, scene_chunk_keyframes, ingestion_tasks IN ACCESS EXCLUSIVE MODE"
    )
    checks = (
        "SELECT EXISTS (SELECT 1 FROM videos WHERE ingestion_status IN ('pending','processing','deleting'))",
        "SELECT EXISTS (SELECT 1 FROM ingestion_tasks WHERE status IN ('pending','queued','processing','retrying'))",
        "SELECT EXISTS (SELECT 1 FROM segments s LEFT JOIN semantic_scenes p ON p.id=s.semantic_scene_id JOIN videos v ON v.id=s.video_id WHERE p.id IS NULL OR p.video_id<>s.video_id OR s.ingestion_fingerprint IS DISTINCT FROM v.ingestion_fingerprint OR s.preview_object_key IS DISTINCT FROM v.preview_object_key)",
        "SELECT EXISTS (SELECT 1 FROM scene_keyframes k JOIN semantic_scenes p ON p.id=k.semantic_scene_id JOIN videos v ON v.id=k.video_id WHERE p.video_id<>k.video_id OR k.ingestion_fingerprint IS DISTINCT FROM v.ingestion_fingerprint)",
        "SELECT EXISTS (SELECT 1 FROM semantic_scenes p JOIN videos v ON v.id=p.video_id WHERE p.ingestion_fingerprint IS DISTINCT FROM v.ingestion_fingerprint)",
        "SELECT EXISTS (SELECT 1 FROM scene_chunk_keyframes m JOIN segments s ON s.id=m.segment_id JOIN scene_keyframes k ON k.id=m.keyframe_id WHERE s.video_id<>k.video_id OR s.semantic_scene_id<>k.semantic_scene_id OR k.timestamp_ms<round((s.ts_start_s*1000)::numeric) OR k.timestamp_ms>=round((s.ts_end_s*1000)::numeric) OR (m.is_representative AND (s.representative_frame_index IS DISTINCT FROM k.frame_index OR s.representative_timestamp_ms IS DISTINCT FROM k.timestamp_ms OR s.thumbnail_object_key IS DISTINCT FROM k.thumbnail_object_key)))",
        "SELECT EXISTS (SELECT 1 FROM segments s LEFT JOIN scene_chunk_keyframes m ON m.segment_id=s.id GROUP BY s.id HAVING count(*) FILTER (WHERE m.is_representative)<>1 OR count(m.keyframe_id)<>s.frame_count)",
        "SELECT EXISTS (SELECT 1 FROM scene_keyframes k WHERE NOT EXISTS (SELECT 1 FROM scene_chunk_keyframes m WHERE m.keyframe_id=k.id))",
    )
    if any(connection.scalar(sa.text(query)) for query in checks):
        raise RuntimeError("Corpus invariants failed; stop writers and preserve the original graph")
    op.drop_index("ix_videos_dataset_split", table_name="videos")
    op.drop_index("ix_videos_external_id", table_name="videos")
    op.drop_index("ix_semantic_scenes_video_id_ts_start_s", table_name="semantic_scenes")
    for table in ("videos", "segments"):
        op.drop_constraint(op.f(f"ck_{table}_frame_count_non_negative"), table, type_="check")
    op.execute(
        "ALTER TABLE videos RENAME CONSTRAINT ck_videos_ck_videos_ingestion_status_allowed TO ck_videos_ingestion_status_allowed"
    )
    op.execute(
        "ALTER TABLE segments RENAME CONSTRAINT ck_segments_ck_segments_privacy_status TO ck_segments_privacy_status"
    )
    op.alter_column("segments", "semantic_scene_id", existing_type=sa.Uuid(), nullable=False)
    columns = {
        "videos": (
            "source_uri",
            "split",
            "duration_s",
            "fps",
            "width",
            "height",
            "frame_count",
            "model_version",
            "updated_at",
        ),
        "segments": (
            "frame_count",
            "embedding_model",
            "model_version",
            "indexed_at",
            "representative_frame_index",
            "representative_timestamp_ms",
            "thumbnail_object_key",
            "preview_object_key",
            "ingestion_fingerprint",
            "created_at",
            "updated_at",
        ),
        "semantic_scenes": (
            "boundary_reason",
            "boundary_score",
            "ingestion_fingerprint",
            "created_at",
            "updated_at",
        ),
        "scene_keyframes": ("ingestion_fingerprint", "created_at", "updated_at"),
    }
    for table, names in columns.items():
        for name in names:
            op.drop_column(table, name)


def downgrade() -> None:
    raise RuntimeError("Restore the verified pre-migration backup and matching application")
