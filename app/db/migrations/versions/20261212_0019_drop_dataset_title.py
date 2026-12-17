"""Remove dataset names and preserve idempotency under the title-free contract."""

import hashlib
import json

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql as pg

revision = "20261212_0019"
down_revision = "20261211_0018"
branch_labels = None
depends_on = None


def upgrade():
    if op.get_context().as_sql:
        raise RuntimeError(
            "An online connection is required to rehash existing datasets before dropping title"
        )
    connection = op.get_bind()
    connection.execute(sa.text("SET LOCAL lock_timeout = '10s'"))
    connection.execute(sa.text("LOCK TABLE datasets, dataset_items IN ACCESS EXCLUSIVE MODE"))
    datasets = sa.table(
        "datasets",
        sa.column("id", pg.UUID()),
        sa.column("query_history", pg.JSONB()),
        sa.column("model_version", sa.String()),
        sa.column("content_hash", sa.String()),
    )
    items = sa.table(
        "dataset_items",
        sa.column("dataset_id", pg.UUID()),
        sa.column("point_id", pg.UUID()),
        sa.column("position", sa.Integer()),
        sa.column("metadata", pg.JSONB()),
    )
    last_id = None
    while True:
        statement = (
            sa.select(datasets.c.id, datasets.c.query_history, datasets.c.model_version)
            .order_by(datasets.c.id)
            .limit(50)
        )
        if last_id is not None:
            statement = statement.where(datasets.c.id > last_id)
        batch = connection.execute(statement).mappings().all()
        if not batch:
            break
        snapshots = {row["id"]: [] for row in batch}
        rows = connection.execute(
            sa.select(items)
            .where(items.c.dataset_id.in_(snapshots))
            .order_by(items.c.dataset_id, items.c.position)
        ).mappings()
        for row in rows:
            snapshot = row["metadata"]
            if not isinstance(snapshot, dict):
                raise RuntimeError(
                    "Invalid dataset snapshot; preserve the database and investigate before migrating"
                )
            snapshots[row["dataset_id"]].append(
                {
                    "point_id": str(row["point_id"]),
                    "metadata": {
                        key: value
                        for key, value in snapshot.items()
                        if key not in {"originalStartSeconds", "originalEndSeconds"}
                    },
                }
            )
        updates = []
        for row in batch:
            payload = {
                "query_history": row["query_history"],
                "model_version": row["model_version"],
                "items": snapshots[row["id"]],
            }
            digest = hashlib.sha256(
                json.dumps(
                    payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False
                ).encode()
            ).hexdigest()
            updates.append({"dataset_identifier": row["id"], "new_digest": digest})
        connection.execute(
            sa.update(datasets)
            .where(datasets.c.id == sa.bindparam("dataset_identifier"))
            .values(content_hash=sa.bindparam("new_digest")),
            updates,
        )
        last_id = batch[-1]["id"]
    op.drop_column("datasets", "title")


def downgrade():
    raise RuntimeError(
        "Restore the verified backup and matching application; deleted dataset names cannot be reconstructed"
    )
