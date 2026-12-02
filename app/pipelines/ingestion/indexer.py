"""Retry-safe Qdrant scene indexing contract."""

from __future__ import annotations

from collections.abc import Sequence

from qdrant_client.models import PointStruct

from core.privacy import is_anonymized_playback
from pipelines.common.errors import PersistenceError
from pipelines.common.types import EmbeddingRecord, SceneRecord
from pipelines.ingestion.scene_metadata import aggregate_scene_metadata, metadata_payload
from repositories.scene_graph import SceneGraph


def build_scene_points(
    scenes: Sequence[SceneRecord],
    embeddings: Sequence[EmbeddingRecord],
    *,
    dataset: str,
    graph: SceneGraph,
    siglip_version: str,
) -> list[object]:
    frames = {row.id: row for row in graph.keyframes}
    memberships = {}
    for link in graph.memberships:
        memberships.setdefault(str(link.segment_id), []).append(frames[link.keyframe_id])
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
        retained = sorted(
            memberships[scene.scene_id], key=lambda f: (f.timestamp_ms, f.frame_index)
        )
        by_index = {frame.frame_index: frame for frame in retained}
        data.update(
            chunk_id=scene.scene_id,
            semantic_scene_id=scene.metadata["semantic_scene_id"],
            semantic_start_ms=scene.metadata["semantic_start_ms"],
            semantic_end_ms=scene.metadata["semantic_end_ms"],
            boundary_reason=scene.metadata["boundary_reason"],
            boundary_score=scene.metadata.get("boundary_score"),
            keyframe_ids=[str(frame.id) for frame in retained],
            vlm_frame_ids=[str(by_index[frame.frame_index].id) for frame in scene.vlm_candidates],
            ingestion_fingerprint=graph.fingerprint,
            ingestion_run_id=graph.run_id,
            caption_embedding_status=scene.metadata["caption_embedding_status"],
            siglip_embedding_version=siglip_version,
            qwen_embedding_version=embedding.version,
            caption_embedding_version=embedding.version if "caption" in embedding.vector else None,
        )
        points.append(PointStruct(id=scene.scene_id, vector=embedding.vector, payload=data))
    return points
