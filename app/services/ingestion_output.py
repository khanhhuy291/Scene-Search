"""Look up existing published point IDs for a duplicate-upload completion."""

from uuid import UUID

from sqlalchemy import text

from core.config import get_settings
from infrastructure.postgres import get_session_factory


async def published_output_ids(video_id: str) -> dict | None:
    # One SQL statement gives the run and memberships from one MVCC snapshot.
    async with get_session_factory()() as session:
        result = await session.execute(
            text("""
            SELECT v.active_ingestion_run_id,
                   ARRAY(SELECT s.id::text FROM segments s WHERE s.video_id=v.id
                         ORDER BY s.ts_start_s, s.id) AS chunks,
                   ARRAY(SELECT k.id::text FROM scene_keyframes k WHERE k.video_id=v.id
                         ORDER BY k.timestamp_ms, k.id) AS keyframes
            FROM videos v WHERE v.id=:video_id
              AND v.active_ingestion_run_id IS NOT NULL AND v.ingestion_status != 'deleting'
        """),
            {"video_id": UUID(video_id)},
        )
        row = result.mappings().one_or_none()
    if row is None:
        return None
    settings = get_settings().qdrant
    return {
        "video_id": video_id,
        "ingestion_run_id": row["active_ingestion_run_id"],
        "collections": [
            {"name": settings.chunk_collection, "kind": "chunks", "point_ids": list(row["chunks"])},
            {
                "name": settings.keyframe_collection,
                "kind": "keyframes",
                "point_ids": list(row["keyframes"]),
            },
        ],
    }
