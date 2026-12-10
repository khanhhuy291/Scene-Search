"""Celery ingestion adapter with durable progress and retry state."""

from __future__ import annotations

import asyncio
import time
from typing import Any
from uuid import UUID

from celery import Task
from loguru import logger

from infrastructure.postgres import close_postgres
from infrastructure.qdrant import close_qdrant
from infrastructure.redis import close_redis
from pipelines.common.errors import (
    IngestionBusyError,
    IngestionCancelledError,
    RetryablePipelineError,
)
from pipelines.ingestion.orchestrator import run_ingestion_pipeline
from repositories import corpus
from repositories.task_status import TaskStatusStoreError, get_task_status, update_task_status
from schemas.task import TaskStatus
from worker.celery_app import celery_app
from worker.ingestion_progress import IngestionProgress
from worker.task_names import INGESTION_TASK_NAME


async def _report_progress(
    task: Task,
    task_id: str,
    *,
    progress: int,
    stage: str,
    telemetry: dict[str, Any] | None = None,
) -> None:
    metrics = telemetry.pop("metrics", {}) if telemetry is not None else {}
    applied = await update_task_status(
        task_id,
        TaskStatus.PROCESSING,
        progress=progress,
        result={"metrics": metrics, "telemetry": telemetry} if telemetry is not None else None,
    )
    if applied is False:
        raise IngestionCancelledError("Video ingestion was cancelled", stage=stage)
    task.update_state(
        state="PROGRESS",
        meta={"progress": progress, "stage": stage, "metrics": metrics, "telemetry": telemetry},
    )


async def _run_ingestion(
    task: Task,
    task_id: str,
    video_id: str,
) -> dict[str, Any]:
    logger.info(
        "Starting video ingestion task {task_id} for {video_path}",
        task_id=task_id,
        video_path="minio",
    )
    previous = None
    try:
        record = await get_task_status(task_id)
        previous = (record.result or {}).get("telemetry") if record else None
    except Exception:
        logger.warning("Could not restore prior telemetry for {}", task_id)
    attempt = int(getattr(getattr(task, "request", None), "retries", 0)) + 1

    async def persist(value, stage, telemetry):
        await _report_progress(task, task_id, progress=value, stage=stage, telemetry=telemetry)

    progress = IngestionProgress(persist, attempt=attempt, previous=previous)
    try:
        await progress.start()
        result = await run_ingestion_pipeline(
            job_id=task_id,
            video_id=video_id,
            progress=progress,
        )
        await progress.stop()
        if progress.failure:
            raise progress.failure
        progress.observe(
            "completed",
            message=(
                "Reusing the existing ingestion"
                if result.get("duplicate")
                else "Search index published"
            ),
        )
        telemetry = progress.snapshot()
        result = {**result, "metrics": telemetry.pop("metrics"), "telemetry": telemetry}
        await update_task_status(
            task_id,
            TaskStatus.COMPLETED,
            progress=100,
            result=result,
        )
        logger.info("Completed video ingestion task {task_id}", task_id=task_id)
        return result
    except IngestionBusyError:
        await progress.stop()
        # A duplicate delivery must not overwrite the executing owner's task state.
        raise
    except Exception as exc:
        await progress.stop()
        failed_stage = progress.stage
        progress.observe("error", message=type(exc).__name__, failed_stage=failed_stage)
        logger.exception("Video ingestion task {task_id} failed", task_id=task_id)
        retryable = isinstance(exc, (RetryablePipelineError, ConnectionError, TaskStatusStoreError))
        retries = getattr(getattr(task, "request", None), "retries", 0)
        max_retries = getattr(task, "max_retries", 3)
        exhausted = retries >= max_retries
        failure_status = TaskStatus.RETRYING if retryable and not exhausted else TaskStatus.FAILED
        if failure_status is TaskStatus.FAILED:
            try:
                await corpus.mark_video_ingestion_failed(UUID(video_id), run_id=task_id)
            except Exception:
                logger.exception("Could not mark video {video_id} as failed", video_id=video_id)
        try:
            telemetry = progress.snapshot()
            await update_task_status(
                task_id,
                failure_status,
                progress=progress.progress,
                result={"metrics": telemetry.pop("metrics"), "telemetry": telemetry},
                error_code=getattr(exc, "stage", None) or type(exc).__name__,
                error=str(exc),
            )
        except Exception:
            logger.exception("Could not persist failure state for task {task_id}", task_id=task_id)
        raise
    finally:
        await progress.stop()


@celery_app.task(
    bind=True,
    name=INGESTION_TASK_NAME,
    autoretry_for=(RetryablePipelineError, ConnectionError, TaskStatusStoreError),
    retry_backoff=True,
    retry_jitter=True,
    retry_kwargs={"max_retries": 3},
)
def process_video_ingestion(
    task: Task,
    task_id: str,
    video_id: str,
) -> dict[str, Any]:
    async def run_and_close() -> dict[str, Any]:
        try:
            return await _run_ingestion(task, task_id, video_id)
        finally:
            results = await asyncio.gather(
                close_redis(),
                close_postgres(),
                close_qdrant(),
                return_exceptions=True,
            )
            for result in results:
                if isinstance(result, BaseException):
                    logger.error("Worker infrastructure cleanup failed: {error}", error=result)

    started = time.perf_counter()
    try:
        return asyncio.run(run_and_close())
    finally:
        logger.bind(task_id=task_id, video_id=video_id).info(
            "Ingestion task finished: task_duration_ms={duration:.2f}",
            duration=(time.perf_counter() - started) * 1000,
        )


__all__ = ["process_video_ingestion"]
