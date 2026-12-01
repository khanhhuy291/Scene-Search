"""Retry-safe Qdrant scene indexing contract."""

from __future__ import annotations

from collections.abc import Sequence
from typing import Protocol

from qdrant_client.models import PointStruct

from core.privacy import is_anonymized_playback
from pipelines.common.errors import PersistenceError, RetryablePersistenceError
from pipelines.common.types import EmbeddingRecord, SceneRecord
from pipelines.ingestion.scene_metadata import aggregate_scene_metadata, metadata_payload
from pipelines.ingestion.vector_index import RepresentationPoints


def build_scene_points(
    scenes: Sequence[SceneRecord], embeddings: Sequence[EmbeddingRecord], *, dataset: str
) -> list[object]:
    by_id = {embedding.scene_id: embedding for embedding in embeddings}
    points: list[object] = []
    for scene in scenes:
        embedding = by_id.get(scene.scene_id)
        if embedding is None:
            raise PersistenceError(
                f"Missing embedding for scene {scene.scene_id}", stage="persistence"
            )
        data = {
            "video_id": scene.video_id,
            "dataset": dataset,
            "granularity": "segment",
            "ts_start_s": scene.start_ms / 1000,
            "ts_end_s": scene.end_ms / 1000,
            "model_version": embedding.version,
            "segment_id": scene.scene_id,
        }

        # Extract rich VLM metadata if generated during ingestion
        primary_frame = scene.representative_frame or (
            scene.keyframes[0] if scene.keyframes else None
        )
        if not scene.metadata.get("vlm_data"):
            aggregate_scene_metadata(scene)
        vlm_data = scene.metadata["vlm_data"]

        frame_index = getattr(primary_frame, "frame_index", 0) if primary_frame else 0
        minio_path = scene.thumbnail_key or f"{scene.video_id}/frame_{frame_index:05d}.jpg"

        data.update(
            frame_id=frame_index,
            representative_frame_index=scene.representative_frame.frame_index
            if scene.representative_frame
            else None,
            representative_timestamp_ms=scene.representative_frame.timestamp_ms
            if scene.representative_frame
            else None,
            frame_name=f"frame_{frame_index:05d}.jpg",
            minio_path=minio_path,
            video_second=round(scene.start_ms / 1000.0, 2),
            scene_id=scene.scene_id,
            start_ms=scene.start_ms,
            end_ms=scene.end_ms,
            privacy_status=scene.privacy_status,
            embedding_model=embedding.model,
            embedding_version=embedding.version,
            thumbnail_key=scene.thumbnail_key,
            video_key=scene.preview_key,
            playback_anonymized=is_anonymized_playback(scene.preview_key),
        )
        data.update(metadata_payload(vlm_data))
        points.append(PointStruct(id=scene.scene_id, vector=embedding.vector, payload=data))
    return points


class _SceneIndexer(Protocol):
    async def reindex_video(self, video_id: str, batch: RepresentationPoints) -> int: ...


async def persist_vectors(
    video_id: str, points: RepresentationPoints, scene_indexer: _SceneIndexer
) -> int:
    try:
        return await scene_indexer.reindex_video(video_id, points)
    except ValueError as exc:
        raise PersistenceError("Invalid Qdrant vector configuration", stage="persistence") from exc
    except Exception as exc:
        from loguru import logger

        logger.exception(
            "Failed to persist Qdrant scene vectors for video {video_id}: {exc}",
            video_id=video_id,
            exc=exc,
        )
        raise RetryablePersistenceError(
            f"Unable to persist Qdrant scene vectors: {exc}", stage="persistence"
        ) from exc


__all__ = ["build_scene_points", "persist_vectors"]
