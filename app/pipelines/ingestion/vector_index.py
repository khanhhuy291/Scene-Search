"""Retry-safe chunk vector persistence scoped to ingestion runs."""

from __future__ import annotations

import asyncio
import math
from typing import Any

import httpx
from loguru import logger
from qdrant_client import models
from qdrant_client.http.exceptions import ResponseHandlingException, UnexpectedResponse

from core.config import QdrantSettings, get_settings
from core.privacy import is_anonymized_playback, is_anonymized_thumbnail
from infrastructure.qdrant import get_qdrant_client
from ml.model_identity import QWEN_DIMENSION, SIGLIP_DIMENSION
from ml.vectors import normalize_vectors
from pipelines.common.errors import PersistenceError, RetryablePersistenceError

CHUNK_VECTORS = {"siglip", "qwen", "caption"}


class SceneVectorIndexer:
    def __init__(self, settings: QdrantSettings | None = None, *, client: Any = None) -> None:
        self.settings = settings or get_settings().qdrant
        self.client = client
        self._dimensions: dict[str, int] = {}

    async def initialize(self) -> None:
        """Reject incompatible vector schemas and provision missing payload indexes."""
        self._dimensions = {
            "siglip": SIGLIP_DIMENSION,
            "qwen": QWEN_DIMENSION,
            "caption": QWEN_DIMENSION,
        }
        await self._preflight_collections(create=True)

    def _client(self):
        return self.client if self.client is not None else get_qdrant_client()

    async def preflight_models(self, dimensions: dict[str, int]) -> None:
        if set(dimensions) != CHUNK_VECTORS or any(size <= 0 for size in dimensions.values()):
            raise ValueError("Invalid encoder dimension contract")
        self._dimensions = dict(dimensions)
        await self._preflight_collections(create=False)

    async def _preflight_collections(self, *, create: bool) -> None:
        try:
            await self._ensure_collection(
                self.settings.chunk_collection,
                {k: self._dimensions.get(k) for k in CHUNK_VECTORS},
                create=create,
            )
        except UnexpectedResponse as exc:
            if exc.status_code == 429 or (exc.status_code or 0) >= 500:
                raise RetryablePersistenceError(
                    "Vector preflight is temporarily unavailable", stage="preflight"
                ) from exc
            raise PersistenceError("Vector preflight was rejected", stage="preflight") from exc
        except (
            ResponseHandlingException,
            httpx.TransportError,
            ConnectionError,
            TimeoutError,
        ) as exc:
            raise RetryablePersistenceError(
                "Unable to reach the vector index", stage="preflight"
            ) from exc

    async def _ensure_collection(self, name, expected, *, create: bool):
        client = self._client()
        if not await client.collection_exists(name):
            if not create:
                return False
            try:
                await client.create_collection(
                    collection_name=name,
                    vectors_config={
                        key: models.VectorParams(size=size, distance=models.Distance.COSINE)
                        for key, size in expected.items()
                    },
                    quantization_config=models.ScalarQuantization(
                        scalar=models.ScalarQuantizationConfig(
                            type=models.ScalarType.INT8,
                            quantile=0.99,
                            always_ram=False,
                        )
                    ),
                )
            except UnexpectedResponse as exc:
                if exc.status_code != 409:
                    raise
                # Another worker won creation; validate its schema below.
        info = await client.get_collection(name)
        vectors = info.config.params.vectors
        if (
            not isinstance(vectors, dict)
            or set(vectors) != set(expected)
            or any(
                (size is not None and vectors[key].size != size)
                or vectors[key].size <= 0
                or vectors[key].distance != models.Distance.COSINE
                for key, size in expected.items()
            )
        ):
            raise ValueError(f"Incompatible collection schema: {name}")
        fields = {
            key: models.PayloadSchemaType.KEYWORD
            for key in (
                "video_id",
                "semantic_scene_id",
                "chunk_id",
                "keyframe_ids",
                "ingestion_fingerprint",
                "ingestion_run_id",
                "siglip_embedding_version",
                "qwen_embedding_version",
                "caption_embedding_version",
                "privacy_status",
                "objects",
                "present_concepts",
                "absent_concepts",
                "dataset",
                "weather",
                "timeofday",
                "scene",
                "behaviors",
            )
        }
        fields.update(
            {
                "ts_start_s": models.PayloadSchemaType.FLOAT,
                "ts_end_s": models.PayloadSchemaType.FLOAT,
            }
        )
        for key, kind in fields.items():
            existing = info.payload_schema.get(key)
            if existing is not None:
                if existing.data_type != kind:
                    raise ValueError(f"Incompatible payload index: {name}.{key}")
            elif create:
                await client.create_payload_index(
                    collection_name=name, field_name=key, field_schema=kind, wait=True
                )
        return True

    async def preflight(self, points, *, run_id, fingerprint, dimensions) -> None:
        if set(dimensions) != CHUNK_VECTORS or any(
            not isinstance(size, int) or size <= 0 for size in dimensions.values()
        ):
            raise ValueError("Invalid encoder dimension contract")
        self._dimensions = dict(dimensions)
        if not points or len({str(point.id) for point in points}) != len(points):
            raise ValueError("Chunk points must be nonempty and distinct")
        if len({point.payload.get("video_id") for point in points}) != 1:
            raise ValueError("Chunk points span multiple videos")
        for point in points:
            if (
                not isinstance(point.vector, dict)
                or not {"siglip", "qwen"} <= set(point.vector) <= CHUNK_VECTORS
            ):
                raise ValueError("Invalid vector names")
            for name, vector in point.vector.items():
                normalize_vectors([vector], dimension=dimensions[name])
            data = point.payload
            if (
                data.get("ingestion_fingerprint") != fingerprint
                or data.get("ingestion_run_id") != run_id
                or data.get("privacy_status") != "verified"
            ):
                raise ValueError("Mixed or unverified chunk publication")
            if not is_anonymized_thumbnail(data.get("thumbnail_key")) or not is_anonymized_playback(
                data.get("video_key")
            ):
                raise ValueError("Chunk points require verified derivative media")
            if data.get("chunk_id") != str(point.id):
                raise ValueError("Chunk identity does not match payload")
            if (data.get("caption_embedding_status") == "ready") != (
                "caption" in point.vector
            ) or data.get("caption_embedding_status") not in ("ready", "not_available"):
                raise ValueError("Caption status does not match vector")
            ids = data.get("keyframe_ids") or []
            if not ids or len(set(ids)) != len(ids):
                raise ValueError("Chunk requires distinct keyframes")
            start, end = data.get("start_ms"), data.get("end_ms")
            if (
                start is None
                or end is None
                or not all(math.isfinite(v) for v in (start, end))
                or not 0 <= start < end
            ):
                raise ValueError("Invalid chunk timestamps")
        await self._preflight_collections(create=True)

    async def delete_by_video(self, video_id: str, *, run_id: str | None = None) -> None:
        if not video_id:
            raise ValueError("video_id must not be empty")
        conditions = [
            models.FieldCondition(key="video_id", match=models.MatchValue(value=video_id))
        ]
        if run_id is not None:
            conditions.append(
                models.FieldCondition(key="ingestion_run_id", match=models.MatchValue(value=run_id))
            )

        name = self.settings.chunk_collection
        if await self._ensure_collection(
            name, {k: self._dimensions.get(k) for k in CHUNK_VECTORS}, create=False
        ):
            await self._client().delete(
                collection_name=name,
                points_selector=models.FilterSelector(filter=models.Filter(must=conditions)),
                wait=True,
            )

    async def reindex_video(self, video_id, points, *, run_id, fingerprint, dimensions) -> int:
        try:
            if any(point.payload.get("video_id") != video_id for point in points):
                raise ValueError("Chunk belongs to another video")
            await self.preflight(
                points, run_id=run_id, fingerprint=fingerprint, dimensions=dimensions
            )
            await self.delete_by_video(video_id, run_id=run_id)
            try:
                for start in range(0, len(points), 256):
                    await self._client().upsert(
                        collection_name=self.settings.chunk_collection,
                        points=list(points[start : start + 256]),
                        wait=True,
                    )
                return len(points)
            except (Exception, asyncio.CancelledError):
                try:
                    await self.delete_by_video(video_id, run_id=run_id)
                except Exception:
                    logger.exception("Failed to remove partial chunks for {}", video_id)
                raise
        except ValueError as exc:
            raise PersistenceError(
                "Invalid Qdrant vector configuration", stage="persistence"
            ) from exc
        except PersistenceError:
            raise
        except Exception as exc:
            raise RetryablePersistenceError(
                "Unable to persist chunk vectors", stage="persistence"
            ) from exc


async def delete_scene_vectors(video_id: str) -> None:
    await SceneVectorIndexer().delete_by_video(video_id)
