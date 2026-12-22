"""Current named-vector chunk writes preserve published runs and clean partial runs."""

from uuid import UUID

import pytest
from qdrant_client import AsyncQdrantClient, models

from core.config import QdrantSettings
from pipelines.common.errors import PersistenceError, RetryablePersistenceError
from pipelines.ingestion.vector_index import SceneVectorIndexer

DIMENSIONS = {"siglip": 2, "qwen": 2, "caption": 2}


def point(n, run="new"):
    identifier = str(UUID(int=n))
    return models.PointStruct(
        id=identifier,
        vector={"siglip": [1.0, 0.0], "qwen": [1.0, 0.0]},
        payload={
            "video_id": "video-1",
            "ingestion_run_id": run,
            "ingestion_fingerprint": "fingerprint",
            "privacy_status": "verified",
            "chunk_id": identifier,
            "keyframe_ids": [str(UUID(int=n + 1000))],
            "thumbnail_key": f"videos/v/keyframes/frame-{n}/thumbnail-yolo-v1/run.jpg",
            "video_key": "videos/v/playback-yolo-v1/run.mp4",
            "caption_embedding_status": "not_available",
            "start_ms": n * 1000,
            "end_ms": (n + 1) * 1000,
        },
    )


@pytest.fixture
async def index():
    client = AsyncQdrantClient(":memory:")

    async def ignore_index(**kwargs):
        pass  # Local Qdrant evaluates filters without an index.

    client.create_payload_index = ignore_index
    yield SceneVectorIndexer(QdrantSettings(chunk_collection="chunks"), client=client), client
    await client.close()


async def write(indexer, points, run="new"):
    return await indexer.reindex_video(
        "video-1", points, run_id=run, fingerprint="fingerprint", dimensions=DIMENSIONS
    )


async def test_chunk_writes_are_batched_and_target_only_current_collection(index, monkeypatch):
    indexer, client = index
    sizes = []
    original = client.upsert

    async def upsert(**kwargs):
        assert kwargs["collection_name"] == "chunks" and kwargs["wait"] is True
        sizes.append(len(kwargs["points"]))
        return await original(**kwargs)

    monkeypatch.setattr(client, "upsert", upsert)
    assert await write(indexer, [point(i) for i in range(1, 258)]) == 257
    assert sizes == [256, 1]


async def test_replacing_staged_run_does_not_delete_old_publication(index):
    indexer, client = index
    await write(indexer, [point(999, "published")], "published")
    await write(indexer, [point(1), point(2)])
    await write(indexer, [point(3)])
    records, _ = await client.scroll("chunks", with_payload=True)
    assert {p.id for p in records} == {str(UUID(int=999)), str(UUID(int=3))}


async def test_partial_failure_cleans_only_failed_run(index, monkeypatch):
    indexer, client = index
    await write(indexer, [point(999, "published")], "published")
    original, batches = client.upsert, []

    async def upsert(**kwargs):
        batches.append(kwargs)
        if len(batches) == 2:
            raise ConnectionError("connection lost")
        return await original(**kwargs)

    monkeypatch.setattr(client, "upsert", upsert)
    with pytest.raises(RetryablePersistenceError):
        await write(indexer, [point(i) for i in range(1, 258)])
    records, _ = await client.scroll("chunks")
    assert [p.id for p in records] == [str(UUID(int=999))]


async def test_incompatible_vector_collection_is_rejected_before_write(index):
    indexer, client = index
    await client.create_collection(
        "chunks",
        vectors_config={"siglip": models.VectorParams(size=2, distance=models.Distance.COSINE)},
    )
    with pytest.raises(PersistenceError):
        await write(indexer, [point(1)])
    assert (await client.count("chunks")).count == 0
