"""Stable error taxonomy for ingestion operations."""


class PipelineError(RuntimeError):
    """Base error carrying the failed pipeline stage."""

    def __init__(self, message: str, *, stage: str = "unknown") -> None:
        super().__init__(message)
        self.stage = stage


class RetryablePipelineError(PipelineError):
    """A transient infrastructure failure that Celery may safely retry."""


class IngestionBusyError(RetryablePipelineError):
    """Another delivery is already executing this video's ingestion."""


class PermanentPipelineError(PipelineError):
    """Invalid input or configuration that retrying cannot repair."""


class VideoAcquireError(PermanentPipelineError):
    pass


class RetryableVideoAcquireError(RetryablePipelineError):
    pass


class VideoDecodeError(PermanentPipelineError):
    pass


class VideoValidationError(PermanentPipelineError):
    pass


class EmbeddingError(PermanentPipelineError):
    pass


class IngestionCancelledError(PermanentPipelineError):
    pass


class PersistenceError(PermanentPipelineError):
    pass


class RetryablePersistenceError(RetryablePipelineError):
    pass


__all__ = [
    "EmbeddingError",
    "IngestionCancelledError",
    "IngestionBusyError",
    "PermanentPipelineError",
    "PersistenceError",
    "PipelineError",
    "RetryablePersistenceError",
    "RetryablePipelineError",
    "RetryableVideoAcquireError",
    "VideoAcquireError",
    "VideoDecodeError",
    "VideoValidationError",
]
