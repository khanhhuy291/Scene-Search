"""Keep one metrics source and remove unused task and feedback metadata."""

import sqlalchemy as sa
from alembic import op

revision = "20261202_0017"
down_revision = "20261202_0016"
branch_labels = None
depends_on = None


def upgrade() -> None:
    connection = op.get_bind()
    op.execute("LOCK TABLE ingestion_tasks, rlhf_feedback IN ACCESS EXCLUSIVE MODE")
    checks = (
        "SELECT EXISTS (SELECT 1 FROM ingestion_tasks WHERE status IN ('pending','queued','processing','retrying'))",
        "SELECT EXISTS (SELECT 1 FROM ingestion_tasks WHERE celery_task_id IS NOT NULL AND celery_task_id<>task_id::text)",
        "SELECT EXISTS (SELECT 1 FROM ingestion_tasks WHERE result ? 'job_id' AND result->>'job_id'<>task_id::text)",
        "SELECT EXISTS (SELECT 1 FROM ingestion_tasks WHERE result ? 'metrics' AND result#>'{telemetry,metrics}' IS NOT NULL AND result->'metrics' IS DISTINCT FROM result#>'{telemetry,metrics}')",
    )
    for key, metric in (
        ("scenes_indexed", "scenes_created"),
        ("vectors_indexed", "qdrant_points_upserted"),
        ("thumbnails_created", "thumbnails_uploaded"),
        ("keyframes_indexed", "keyframes_indexed"),
        ("keyframes_persisted", "keyframes_persisted"),
    ):
        query = sa.text(
            f"SELECT EXISTS (SELECT 1 FROM ingestion_tasks WHERE result ? '{key}' AND result->'{key}' IS DISTINCT FROM result#>'{{metrics,{metric}}}')"
        )
        if connection.scalar(query):
            raise RuntimeError(f"Task counter mismatch: {key}; preserve its original result")
    if any(connection.scalar(sa.text(query)) for query in checks):
        raise RuntimeError("Task identity or metrics mismatch; preserve original results")
    op.execute("""
        UPDATE ingestion_tasks
        SET result = result - ARRAY['job_id','scenes_indexed','vectors_indexed',
            'thumbnails_created','keyframes_indexed','keyframes_persisted']
        WHERE result IS NOT NULL
    """)
    op.execute("""
        UPDATE ingestion_tasks
        SET result = jsonb_set(result, '{metrics}', result#>'{telemetry,metrics}')
        WHERE NOT result ? 'metrics' AND result#>'{telemetry,metrics}' IS NOT NULL
    """)
    op.execute("""
        UPDATE ingestion_tasks
        SET result = jsonb_set(result, '{telemetry}',
            (result->'telemetry') - ARRAY['metrics','version'])
        WHERE jsonb_typeof(result->'telemetry') = 'object'
    """)
    op.drop_column("ingestion_tasks", "celery_task_id")
    op.drop_column("rlhf_feedback", "updated_at")


def downgrade() -> None:
    raise RuntimeError("Restore the verified pre-migration backup and matching application")
