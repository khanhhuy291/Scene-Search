"""Bounded, durable job telemetry; safe updates from media/model worker threads."""

from __future__ import annotations

import asyncio
import threading
import time
from collections import deque
from datetime import UTC, datetime
from typing import Any


class IngestionProgress:
    def __init__(self, sink, *, attempt=1, previous=None, interval=3.0):
        self.sink = sink
        self.attempt = attempt
        self.interval = interval
        self.started = time.monotonic()
        self.entered = self.started
        self.stage = "worker_starting"
        self.progress = 0
        self.details: dict[str, Any] = {}
        self.metrics: dict[str, Any] = {}
        self.durations: dict[str, float] = {}
        self.events = deque((previous or {}).get("events", [])[-200:], maxlen=200)
        self.lock = threading.RLock()
        self.write_lock = asyncio.Lock()
        self.failure: Exception | None = None
        self._pulse = None
        self.enabled = False
        self.observe("worker_starting", message="Worker received the job", force=True)

    def bind_metrics(self, metrics):
        self.metrics = metrics

    def observe(self, stage, *, message=None, force=False, **details):
        with self.lock:
            now = time.monotonic()
            changed = stage != self.stage
            if changed:
                self.durations[self.stage] = self.durations.get(self.stage, 0) + now - self.entered
                self.stage, self.entered = stage, now
            self.details.update(details)
            if changed or message or force:
                self.events.append(
                    {
                        "at": datetime.now(UTC).isoformat(),
                        "stage": stage,
                        "message": message or stage,
                        "attempt": self.attempt,
                        "details": details,
                    }
                )

    def update_details(self, **details):
        with self.lock:
            self.details.update(details)

    def snapshot(self):
        with self.lock:
            now = time.monotonic()
            durations = dict(self.durations)
            durations[self.stage] = durations.get(self.stage, 0) + now - self.entered
            return {
                "version": 1,
                "stage": self.stage,
                "attempt": self.attempt,
                "heartbeat_at": datetime.now(UTC).isoformat(),
                "attempt_elapsed_s": round(now - self.started, 2),
                "stage_elapsed_s": round(now - self.entered, 2),
                "stage_durations_s": {k: round(v, 2) for k, v in durations.items()},
                "details": dict(self.details),
                "metrics": dict(self.metrics),
                "events": list(self.events),
            }

    async def flush(self):
        async with self.write_lock:
            await self.sink(self.progress, self.stage, self.snapshot())

    async def __call__(self, value, stage):
        await self.report(value, stage)

    async def report(self, value, stage, details=None):
        if self.failure:
            raise self.failure
        self.enabled = True
        self.progress = max(self.progress, min(99, value))
        self.observe(stage, **(details or {}))
        await self.flush()

    async def start(self):
        self._pulse = asyncio.create_task(self._heartbeat())

    async def _heartbeat(self):
        while True:
            await asyncio.sleep(self.interval)
            if not self.enabled:
                continue
            try:
                await self.flush()
            except Exception as exc:
                # Surface cancellation/storage failure at the next pipeline boundary;
                # don't cancel a thread still using media files during cleanup.
                self.failure = exc
                return

    async def stop(self):
        if self._pulse is not None:
            self._pulse.cancel()
            await asyncio.gather(self._pulse, return_exceptions=True)
            self._pulse = None
