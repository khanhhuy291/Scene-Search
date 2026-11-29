import asyncio
import time
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import av
import pytest
from PIL import Image

from core.config import Settings
from ml.anonymize import FullFrameDetector
from pipelines.ingestion.orchestrator import PipelineDependencies, run_ingestion_pipeline
from schemas.task import TaskStatus
from worker.ingestion_progress import IngestionProgress
from worker.tasks import ingestion

TASK = "11111111-1111-4111-8111-111111111111"
VIDEO = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"


async def test_heartbeat_keeps_running_during_synchronous_model_work():
    writes = []

    async def sink(value, stage, snapshot):
        writes.append((value, stage, snapshot))

    reporter = IngestionProgress(sink, interval=0.01)
    await reporter.start()
    try:
        await reporter(50, "qwen")
        await asyncio.to_thread(time.sleep, 0.07)
    finally:
        await reporter.stop()
    assert len(writes) >= 3
    assert all(stage == "qwen" for _, stage, _ in writes)
    assert writes[-1][2]["stage_elapsed_s"] > 0
    assert len(writes[-1][2]["events"]) == 2


async def test_log_is_bounded_monotonic_and_includes_retry_context():
    reporter = IngestionProgress(AsyncMock(), attempt=2, previous={"events": [{"stage": "old"}]})
    await reporter(60, "vlm")
    await reporter(35, "siglip_embedding_scene_building")
    for i in range(220):
        reporter.observe("vlm", message="retry", vlm_attempt=i)
    assert reporter.progress == 60
    state = reporter.snapshot()
    assert state["attempt"] == 2 and len(state["events"]) == 200
    assert state["events"][-1]["details"]["vlm_attempt"] == 219
    assert "vlm" in state["stage_durations_s"]


async def test_reporter_surfaces_cancellation_at_next_safe_boundary():
    from pipelines.common.errors import IngestionCancelledError

    async def sink(value, stage, telemetry):
        raise IngestionCancelledError("cancelled")

    reporter = IngestionProgress(sink, interval=0.01)
    reporter.enabled = True
    await reporter.start()
    await asyncio.sleep(0.04)
    with pytest.raises(IngestionCancelledError):
        await reporter(50, "vlm")
    await reporter.stop()


async def test_worker_persists_stage_metrics_and_preserves_ids_on_completion():
    task = SimpleNamespace(update_state=lambda **kw: None, request=SimpleNamespace(retries=0))

    async def pipeline(**kwargs):
        progress = kwargs["progress"]
        progress.bind_metrics({"sampled_frames": 7})
        await progress(50, "vlm")
        return {
            "video_id": VIDEO,
            "qdrant": {"collections": [{"name": "chunks", "point_ids": ["p1"]}]},
        }

    with (
        patch.object(ingestion, "get_task_status", AsyncMock(return_value=None)),
        patch.object(ingestion, "run_ingestion_pipeline", pipeline),
        patch.object(ingestion, "update_task_status", AsyncMock(return_value=True)) as update,
    ):
        result = await ingestion._run_ingestion(task, TASK, VIDEO)
    processing = update.await_args_list[0].kwargs["result"]["telemetry"]
    assert processing["stage"] == "vlm" and processing["metrics"]["sampled_frames"] == 7
    assert update.await_args_list[-1].args[1] == TaskStatus.COMPLETED
    assert result["qdrant"]["collections"][0]["point_ids"] == ["p1"]
    assert result["telemetry"]["stage"] == "completed"


async def test_worker_failure_keeps_last_stage_and_partial_counters():
    from pipelines.common.errors import VideoValidationError

    task = SimpleNamespace(update_state=lambda **kw: None, request=SimpleNamespace(retries=0))

    async def pipeline(**kwargs):
        progress = kwargs["progress"]
        await progress(80, "playback_anonymization")
        progress.bind_metrics({"playback_frames": 40})
        raise VideoValidationError("bad input", stage="preview_generation")

    with (
        patch.object(ingestion, "get_task_status", AsyncMock(return_value=None)),
        patch.object(ingestion, "run_ingestion_pipeline", pipeline),
        patch.object(ingestion.corpus, "mark_video_ingestion_failed", AsyncMock()),
        patch.object(ingestion, "update_task_status", AsyncMock(return_value=True)) as update,
        pytest.raises(VideoValidationError),
    ):
        await ingestion._run_ingestion(task, TASK, VIDEO)
    final = update.await_args_list[-1].kwargs
    assert final["progress"] == 80
    assert final["result"]["telemetry"]["details"]["failed_stage"] == "playback_anonymization"
    assert final["result"]["telemetry"]["metrics"]["playback_frames"] == 40


async def test_real_pipeline_publishes_exact_qdrant_ids_and_live_progress(tmp_path, monkeypatch):
    # Real decode/sampling/chunking/thumbnail/playback/pooling/representation;
    # only inference and external stores are replaced, no real user video touched.
    source = tmp_path / "source.mp4"
    with av.open(str(source), "w") as output:
        stream = output.add_stream("libx264", rate=4)
        stream.width = stream.height = 48
        stream.pix_fmt = "yuv420p"
        for i in range(16):
            with Image.new("RGB", (48, 48), (i * 10, 70, 90)) as im:
                frame = av.VideoFrame.from_image(im)
            frame.pts = i
            output.mux(stream.encode(frame))
        output.mux(stream.encode())

    class Encoder:
        dimension = 3
        model_version = "test-v1"

        def encode_images(self, images):
            return [[1.0, 0.0, 0.0] for _ in images]

        def encode_texts(self, texts):
            return [[1.0, 0.0, 0.0] for _ in texts]

    class Repository:
        @asynccontextmanager
        async def ingestion_lease(self, video_id):
            yield

        async def get_video_for_pipeline(self, video_id):
            return SimpleNamespace(
                raw_object_key="raw.mp4",
                checksum="test",
                ingested_at=None,
                ingestion_status="processing",
                active_ingestion_run_id=None,
                dataset="test",
            )

        assert_ingestion_owner = AsyncMock()
        preflight_scene_graph = AsyncMock()
        reserve_scene_publication = AsyncMock()
        publish_scene_graph = AsyncMock()
        owns_scene_graph = AsyncMock(return_value=True)

    class Storage:
        def download_file(self, key, path):
            import shutil

            shutil.copyfile(source, path)

        def upload_file(self, *args, **kwargs):
            pass

        def delete_object(self, *args):
            pass

    class Indexer:
        batch = None
        preflight_models = AsyncMock()
        preflight = AsyncMock()
        delete_by_video = AsyncMock()

        async def reindex_video(self, video_id, batch):
            self.batch = batch
            return len(batch.chunks) + len(batch.keyframes)

    settings = Settings()
    settings.llm.api_key = None
    settings.ml.batch_size = 2
    settings.video.sample_fps = 2
    writes = []

    async def sink(value, stage, telemetry):
        writes.append(telemetry)

    progress = IngestionProgress(sink, interval=0.01)
    indexer = Indexer()
    monkeypatch.setattr("pipelines.ingestion.orchestrator.invalidate_catalog", AsyncMock())
    await progress.start()
    try:
        result = await run_ingestion_pipeline(
            job_id=TASK,
            video_id=VIDEO,
            progress=progress,
            dependencies=PipelineDependencies(
                Repository(),
                indexer,
                Storage(),
                Storage(),
                Encoder(),
                FullFrameDetector(),
                settings,
                siglip_encoder=Encoder(),
            ),
        )
    finally:
        await progress.stop()
    collections = result["qdrant"]["collections"]
    assert collections[0]["point_ids"] == [str(p.id) for p in indexer.batch.chunks]
    assert collections[1]["point_ids"] == [str(p.id) for p in indexer.batch.keyframes]
    assert result["qdrant"]["ingestion_run_id"] == TASK
    assert progress.snapshot()["metrics"]["playback_frames"] == 16
    stages = {event["stage"] for event in progress.snapshot()["events"]}
    assert {
        "vlm",
        "playback_anonymization",
        "playback_verification",
        "vector_persistence",
        "publication",
    } <= stages
    assert writes[-1]["metrics"]["qdrant_points_upserted"] == result["vectors_indexed"]


async def test_duplicate_upload_returns_existing_published_point_ids():
    from api.v1.ingestion import _completed_output
    from schemas.task import TaskStatusResponse

    record = TaskStatusResponse(
        task_id=TASK,
        video_id=VIDEO,
        status=TaskStatus.COMPLETED,
        result={"duplicate": True, "video_id": VIDEO},
    )
    artifacts = {
        "video_id": VIDEO,
        "ingestion_run_id": "active",
        "collections": [{"name": "chunks", "kind": "chunks", "point_ids": ["existing-point"]}],
    }
    with patch("services.ingestion_output.published_output_ids", AsyncMock(return_value=artifacts)):
        response = await _completed_output(record)
    assert response.result["qdrant"]["collections"][0]["point_ids"] == ["existing-point"]
    assert "qdrant" not in record.result


def test_celery_fallback_preserves_live_telemetry():
    from api.v1.ingestion import _celery_fallback

    result = SimpleNamespace(
        state="PROGRESS",
        info={"progress": 40, "telemetry": {"stage": "vlm"}},
        successful=lambda: False,
        failed=lambda: False,
    )
    with patch("api.v1.ingestion.AsyncResult", return_value=result):
        response = _celery_fallback(TASK)
    assert response.result["telemetry"]["stage"] == "vlm"
