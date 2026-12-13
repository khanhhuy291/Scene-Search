"""Read-only ingestion readiness from existing services and task telemetry."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime

from loguru import logger

from core.config import get_settings
from repositories.task_status import list_task_statuses
from schemas.admin import IngestionReadiness
from schemas.task import TaskStatus
from services.embedding_model import embedding_model_request


def _worker_privacy() -> str:
    from worker.celery_app import celery_app

    with celery_app.connection_for_read(connect_timeout=1.0) as connection:
        connection.ensure_connection(max_retries=0)
        stats = celery_app.control.inspect(timeout=1.0, connection=connection).stats() or {}
    privacy = [
        node.get("ingestion_readiness", {}).get("privacy")
        for node in stats.values()
        if node.get("ingestion_readiness", {}).get("consumes_ingestion") is not False
    ]
    # Mixed worker capabilities must not be presented as fully verified.
    if privacy and all(value == "initialized" for value in privacy):
        return "initialized"
    if privacy and all(value in {"initialized", "checkpoint_verified"} for value in privacy):
        return "checkpoint_verified"
    return "not_checked"


async def get_ingestion_readiness() -> IngestionReadiness:
    now = datetime.now(UTC)
    results = await asyncio.gather(
        asyncio.wait_for(embedding_model_request("status"), timeout=5.0),
        asyncio.to_thread(_worker_privacy),
        asyncio.wait_for(list_task_statuses(limit=12), timeout=5.0),
        return_exceptions=True,
    )
    embedding_result, privacy_result, jobs_result = results
    embedding = None if isinstance(embedding_result, BaseException) else embedding_result
    privacy = "not_checked" if isinstance(privacy_result, BaseException) else privacy_result
    jobs_available = not isinstance(jobs_result, BaseException)
    jobs = [] if isinstance(jobs_result, BaseException) else jobs_result[0]
    for result in results:
        if isinstance(result, BaseException):
            logger.warning("Ingestion readiness check failed: {}", type(result).__name__)

    worker = "available" if privacy != "not_checked" else "unverified"
    # Solo workers may not answer control requests while executing a task.
    if worker == "unverified" and jobs_available:
        try:
            processing, _ = await asyncio.wait_for(
                list_task_statuses(limit=1, status=TaskStatus.PROCESSING), timeout=5.0
            )
        except Exception as exc:
            logger.warning("Processing heartbeat check failed: {}", type(exc).__name__)
            processing = []
        for job in processing:
            heartbeat = (job.result or {}).get("telemetry", {}).get("heartbeat_at")
            if job.status != "processing" or not heartbeat:
                continue
            try:
                age = (datetime.now(UTC) - datetime.fromisoformat(heartbeat)).total_seconds()
            except (ValueError, TypeError):
                continue
            if 0 <= age <= 30:
                worker = "active"
                break

    key = get_settings().llm.api_key
    vlm = "not_checked" if key and key.get_secret_value().strip() else "not_configured"
    vlm_checked_at = None
    if vlm == "not_checked":
        observed = sorted(
            jobs, key=lambda job: job.updated_at or job.created_at or now, reverse=True
        )
        for job in observed:
            result = job.result or {}
            status = result.get("metadata_status")
            if status not in {"success", "partial", "failed"}:
                continue
            vlm = {"success": "last_success", "partial": "last_partial", "failed": "last_failure"}[
                status
            ]
            checked = job.updated_at or job.finished_at
            vlm_checked_at = checked.isoformat() if checked else None
            break

    state, reason, action = "unknown", "embedding_unavailable", "check"
    if embedding is not None:
        if embedding.state in {"loading", "unloading"}:
            state, reason = "preparing", "preparing"
        elif embedding.state == "unloaded":
            state, reason, action = "blocked", "unloaded", "prepare"
        elif embedding.state == "error":
            error = (embedding.error or "").lower()
            restart = any(
                marker in error
                for marker in (
                    "cuda context failed",
                    "illegal memory access",
                    "device-side assert",
                    "unspecified launch failure",
                    "cuda_error_launch_failed",
                    "device is lost",
                    "cuda was requested but cannot initialize",
                )
            )
            state = "blocked"
            reason = "restart_required" if restart else "embedding_error"
            action = "check" if restart else "retry_prepare"
        elif not jobs_available:
            state, reason = "blocked", "database_unavailable"
        elif worker == "unverified":
            state, reason = "unknown", "worker_unverified"
        else:
            state = (
                "limited" if vlm in {"not_configured", "last_partial", "last_failure"} else "ready"
            )
            reason = "metadata_unavailable" if state == "limited" else "ready"

    return IngestionReadiness(
        state=state,
        reason=reason,
        action=action,
        can_upload=state in {"ready", "limited"},
        checked_at=now.isoformat(),
        embedding=embedding,
        worker=worker,
        privacy=privacy,
        vlm=vlm,
        vlm_checked_at=vlm_checked_at,
    )
