"""In-memory APM Trace Recorder for tracking fine-grained execution spans of the Search & Chat AI pipeline."""

from __future__ import annotations

import collections
import math
import re
import threading
import time
import uuid
from collections.abc import Awaitable, Callable, Generator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import asdict, dataclass, field
from datetime import UTC, datetime
from functools import wraps
from typing import Any, ParamSpec, TypeVar

from loguru import logger


@dataclass
class TraceSpan:
    name: str
    category: str  # "parser" | "llm" | "embedding" | "vectordb" | "cache" | "rerank" | "chat"
    start_offset_ms: float
    duration_ms: float
    details: dict[str, Any] = field(default_factory=dict)


@dataclass
class ExecutionTrace:
    id: str
    timestamp: str
    query: str
    type: str  # "search" | "chat"
    route: str  # "fast_path" | "agentic_path" | "reject_ood"
    status: str  # "ok" | "fallback_429" | "error" | "degraded"
    total_duration_ms: float
    spans: list[TraceSpan] = field(default_factory=list)
    metrics: dict[str, Any] = field(default_factory=dict)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class TraceContext:
    """Thread-safe context manager for recording sub-spans within a single request trace."""

    def __init__(
        self, trace_id: str, query: str, trace_type: str = "search", route: str = "fast_path"
    ) -> None:
        self.trace_id = trace_id
        self.query = query
        self.trace_type = trace_type
        self.route = route
        self.status = "ok"
        self.start_time = time.perf_counter()
        self.spans: list[TraceSpan] = []
        self._lock = threading.Lock()
        self.metrics: dict[str, Any] = {}

    @contextmanager
    def span(
        self, name: str, category: str, details: dict[str, Any] | None = None
    ) -> Generator[dict[str, Any], None, None]:
        span_start = time.perf_counter()
        start_offset_ms = max(0.0, (span_start - self.start_time) * 1000)
        span_details = details.copy() if details else {}
        try:
            yield span_details
        finally:
            duration_ms = max(0.01, (time.perf_counter() - span_start) * 1000)
            with self._lock:
                if len(self.spans) < 200:
                    self.spans.append(
                        TraceSpan(
                            name=name,
                            category=category,
                            start_offset_ms=round(start_offset_ms, 2),
                            duration_ms=round(duration_ms, 2),
                            details=span_details,
                        )
                    )

    def record_metric(self, key: str, value: Any) -> None:
        with self._lock:
            self.metrics[key] = value

    def finish(self, status: str = "ok") -> ExecutionTrace:
        total_duration_ms = max(0.1, (time.perf_counter() - self.start_time) * 1000)
        self.status = status
        with self._lock:
            return ExecutionTrace(
                id=self.trace_id,
                timestamp=datetime.now(UTC).isoformat(),
                query=self.query,
                type=self.trace_type,
                route=self.route,
                status=self.status,
                total_duration_ms=round(total_duration_ms, 2),
                spans=list(self.spans),
                metrics=dict(self.metrics),
            )


class SystemTraceRecorder:
    """Singleton in-memory circular buffer for storing and serving recent execution traces."""

    def __init__(self, maxlen: int = 100) -> None:
        self._lock = threading.Lock()
        self._buffer: collections.deque[ExecutionTrace] = collections.deque(maxlen=maxlen)

    def create_context(
        self, query: str, trace_type: str = "search", route: str = "fast_path"
    ) -> TraceContext:
        trace_id = f"tr-{uuid.uuid4().hex[:10]}"
        return TraceContext(trace_id=trace_id, query=query, trace_type=trace_type, route=route)

    def record(self, trace: ExecutionTrace) -> None:
        with self._lock:
            self._buffer.appendleft(trace)

    def get_recent(self, limit: int = 50, trace_type: str | None = None) -> list[dict[str, Any]]:
        return self.get_page(limit=limit, trace_type=trace_type)["traces"]

    def get_page(
        self, limit: int = 50, offset: int = 0, trace_type: str | None = None, q: str = ""
    ) -> dict[str, Any]:
        query = q.strip().casefold()
        matches = [
            trace
            for trace in self._snapshot()
            if (not trace_type or trace.type == trace_type)
            and (
                not query
                or any(query in value.casefold() for value in (trace.id, trace.query, trace.route))
            )
        ]
        return {
            "traces": [trace.to_dict() for trace in matches[offset : offset + limit]],
            "total": len(matches),
            "limit": limit,
            "offset": offset,
        }

    def get_by_id(self, trace_id: str) -> dict[str, Any] | None:
        for t in self._snapshot():
            if t.id == trace_id:
                return t.to_dict()
        return None

    def _snapshot(self) -> list[ExecutionTrace]:
        with self._lock:
            return list(self._buffer)

    def clear(self) -> None:
        with self._lock:
            self._buffer.clear()

    def get_summary_stats(self) -> dict[str, Any]:
        traces = self._snapshot()
        count = len(traces)
        if count == 0:
            return {
                "total_traces": 0,
                "avg_latency_ms": 0.0,
                "p50_latency_ms": 0.0,
                "p95_latency_ms": 0.0,
                "error_rate_pct": 0.0,
            }

        latencies = sorted([t.total_duration_ms for t in traces])
        avg_lat = sum(latencies) / count
        p50 = latencies[max(0, math.ceil(count * 0.50) - 1)]
        p95 = latencies[max(0, math.ceil(count * 0.95) - 1)]
        errors = sum(1 for t in traces if t.status in ("error", "fallback_429", "degraded"))
        error_rate = (errors / count) * 100

        return {
            "total_traces": count,
            "avg_latency_ms": round(avg_lat, 2),
            "p50_latency_ms": round(p50, 2),
            "p95_latency_ms": round(p95, 2),
            "error_rate_pct": round(error_rate, 1),
        }


_tracer = SystemTraceRecorder(maxlen=100)
_current_trace: ContextVar[TraceContext | None] = ContextVar("execution_trace", default=None)
P = ParamSpec("P")
R = TypeVar("R")


def get_tracer() -> SystemTraceRecorder:
    return _tracer


@contextmanager
def record_request(query: str, trace_type: str, route: str) -> Generator[None, None, None]:
    if _current_trace.get() is not None:
        yield
        return
    try:
        sensitive = re.search(
            r"password|mật khẩu|mat khau|token|bearer|authorization|credential|secret|api.?key|sk-|nvapi-|eyJ[A-Za-z0-9_-]+\.",
            query,
            re.I,
        )
        safe_query = "[sensitive input omitted]" if sensitive else query[:2000]
        ctx = get_tracer().create_context(safe_query, trace_type, route)
    except Exception as exc:
        logger.warning("APM initialization failed: {}", type(exc).__name__)
        yield
        return
    token = _current_trace.set(ctx)
    try:
        yield
    except BaseException:
        ctx.status = "error"
        raise
    finally:
        _current_trace.reset(token)
        try:
            get_tracer().record(ctx.finish(status=ctx.status))
        except Exception as exc:
            logger.warning("APM recording failed: {}", type(exc).__name__)


@contextmanager
def trace_span(name: str, category: str) -> Generator[None, None, None]:
    ctx = _current_trace.get()
    started = time.perf_counter()
    try:
        yield
    finally:
        if ctx is not None:
            try:
                with ctx._lock:
                    if len(ctx.spans) < 200:
                        ctx.spans.append(
                            TraceSpan(
                                name=name,
                                category=category,
                                start_offset_ms=round(max(0, (started - ctx.start_time) * 1000), 2),
                                duration_ms=round(
                                    max(0.01, (time.perf_counter() - started) * 1000), 2
                                ),
                            )
                        )
            except Exception as exc:
                logger.warning("APM span failed: {}", type(exc).__name__)


def trace_stage(
    name: str, category: str
) -> Callable[[Callable[P, Awaitable[R]]], Callable[P, Awaitable[R]]]:
    def decorate(func: Callable[P, Awaitable[R]]) -> Callable[P, Awaitable[R]]:
        @wraps(func)
        async def measured(*args: P.args, **kwargs: P.kwargs) -> R:
            with trace_span(name, category):
                return await func(*args, **kwargs)

        return measured

    return decorate


def update_trace(*, status: str | None = None, **metrics: Any) -> None:
    ctx = _current_trace.get()
    if ctx is not None:
        try:
            if status is not None:
                ctx.status = status
            for key, value in metrics.items():
                ctx.record_metric(key, value)
        except Exception as exc:
            logger.warning("APM metric failed: {}", type(exc).__name__)
