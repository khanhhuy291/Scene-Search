"""Remove the unused approval and persisted dataset module."""

import sqlalchemy as sa
from alembic import op

revision = "20261202_0015"
down_revision = "20261201_0014"
branch_labels = None
depends_on = None


def upgrade() -> None:
    connection = op.get_bind()
    op.execute("SET LOCAL lock_timeout = '10s'")
    op.execute("LOCK TABLE review_decisions, datasets, review_sessions IN ACCESS EXCLUSIVE MODE")
    for table in ("review_decisions", "datasets", "review_sessions"):
        if connection.scalar(sa.text(f'SELECT EXISTS (SELECT 1 FROM "{table}")')):
            raise RuntimeError(f"Preserve populated retired table before migration: {table}")
    for table in ("review_decisions", "datasets", "review_sessions"):
        op.drop_table(table)


def downgrade() -> None:
    raise RuntimeError("Restore the verified pre-migration backup and matching application")
