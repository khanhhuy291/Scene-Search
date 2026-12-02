"""Celery caption refresh adapter with cooperative cancellation and retries."""

from __future__ import annotations

import asyncio
from typing import Any

from celery import Task
from loguru import logger

from infrastructure.postgres import close_postgres
from infrastructure.qdrant import close_qdrant
from infrastructure.redis import close_redis
from pipelines.common.errors import IngestionCancelledError, RetryablePipelineError
from repositories.task_status import TaskStatusStoreError, update_task_status
from schemas.task import TaskStatus
from services.caption_refresh import refresh_fallback_captions as refresh_payloads
from worker.celery_app import celery_app
from worker.task_names import CAPTION_REFRESH_TASK_NAME


async def _run_refresh(
    task: Task,
    task_id: str,
    video_ids: list[str] | None,
) -> dict[str, Any]:
    async def progress(value: int) -> None:
        applied = await update_task_status(
            task_id, TaskStatus.PROCESSING, progress=max(1, min(value, 99))
        )
        if applied is False:
            raise IngestionCancelledError(
                "Caption refresh task was cancelled", stage="caption_refresh"
            )
        task.update_state(state="PROGRESS", meta={"progress": value, "stage": "caption_refresh"})

    try:
        await progress(1)
        result = await refresh_payloads(
            video_ids=set(video_ids) if video_ids else None,
            progress=progress,
        )
        applied = await update_task_status(
            task_id,
            TaskStatus.COMPLETED,
            progress=100,
            result=result,
        )
        if applied is False:
            raise IngestionCancelledError(
                "Caption refresh task was cancelled", stage="caption_refresh"
            )
        logger.info(
            "Caption refresh task {task_id} completed: {result}", task_id=task_id, result=result
        )
        return result
    except IngestionCancelledError:
        raise
    except Exception as exc:
        logger.exception("Caption refresh task {task_id} failed", task_id=task_id)
        try:
            retryable = isinstance(
                exc, (RetryablePipelineError, ConnectionError, TaskStatusStoreError)
            )
            exhausted = task.request.retries >= task.max_retries
            await update_task_status(
                task_id,
                TaskStatus.RETRYING if retryable and not exhausted else TaskStatus.FAILED,
                progress=0,
                error=str(exc),
                error_code="caption_refresh_failed",
            )
        except Exception:
            logger.exception(
                "Could not persist caption refresh failure for {task_id}", task_id=task_id
            )
        raise


@celery_app.task(
    bind=True,
    name=CAPTION_REFRESH_TASK_NAME,
    autoretry_for=(RetryablePipelineError, ConnectionError, TaskStatusStoreError),
    retry_backoff=True,
    retry_jitter=True,
    max_retries=2,
)
def refresh_fallback_captions(
    task: Task,
    task_id: str,
    video_ids: list[str] | None = None,
) -> dict[str, Any]:
    async def run_and_close() -> dict[str, Any]:
        try:
            return await _run_refresh(task, task_id, video_ids)
        finally:
            results = await asyncio.gather(
                close_redis(), close_postgres(), close_qdrant(), return_exceptions=True
            )
            for result in results:
                if isinstance(result, BaseException):
                    logger.error(
                        "Caption refresh infrastructure cleanup failed: {error}", error=result
                    )

    return asyncio.run(run_and_close())


__all__ = ["refresh_fallback_captions"]
