"""SQLAlchemy models.

Importing every model here keeps ``Base.metadata`` complete, which is what
Alembic autogenerate inspects.
"""

from db.models.base import Base, TimestampMixin, UUIDPrimaryKeyMixin
from db.models.corpus import (
    SceneChunkKeyframe,
    SceneKeyframe,
    Segment,
    SemanticScene,
    Video,
)
from db.models.dataset import Dataset, DatasetItem
from db.models.ingestion_task import IngestionTask
from db.models.review import User, UserRole
from db.models.rlhf import RLHFFeedback

__all__ = [
    "Base",
    "Dataset",
    "DatasetItem",
    "IngestionTask",
    "RLHFFeedback",
    "Segment",
    "SemanticScene",
    "SceneKeyframe",
    "SceneChunkKeyframe",
    "TimestampMixin",
    "UUIDPrimaryKeyMixin",
    "User",
    "UserRole",
    "Video",
]
