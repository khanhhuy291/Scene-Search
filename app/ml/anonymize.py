"""Face and plate anonymization for displayed assets (ADR-0003).

Production ingestion passes a YOLO face/plate detector explicitly. The shared
blur-region protocol also supports deterministic test fixtures. Only verified
derivatives may reach display consumers.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Protocol, runtime_checkable

if TYPE_CHECKING:  # pragma: no cover - typing only
    from PIL.Image import Image

MIN_REGION_PIXELS = 6


@dataclass(frozen=True)
class BlurRegion:
    """An axis-aligned region to obscure, in pixel coordinates."""

    x1: float
    y1: float
    x2: float
    y2: float
    reason: str

    @property
    def width(self) -> float:
        return self.x2 - self.x1

    @property
    def height(self) -> float:
        return self.y2 - self.y1

    def clamped(self, width: int, height: int) -> BlurRegion:
        return BlurRegion(
            x1=max(0.0, min(self.x1, width)),
            y1=max(0.0, min(self.y1, height)),
            x2=max(0.0, min(self.x2, width)),
            y2=max(0.0, min(self.y2, height)),
            reason=self.reason,
        )

    def is_meaningful(self) -> bool:
        return self.width >= MIN_REGION_PIXELS and self.height >= MIN_REGION_PIXELS


@runtime_checkable
class BlurRegionDetector(Protocol):
    """Produces the regions of a frame that must be obscured."""

    def detect(self, image: Image) -> list[BlurRegion]: ...


def apply_blur(image: Image, regions: list[BlurRegion]) -> Image:
    """Return a copy of ``image`` with each region Gaussian-blurred.

    The blur radius scales with region size. A fixed radius would leave a large
    nearby face recognizable while destroying a distant one unnecessarily.
    """

    from PIL import ImageFilter

    if not regions:
        return image.copy()

    output = image.copy()
    for region in regions:
        box = (
            int(region.x1),
            int(region.y1),
            int(max(region.x1 + 1, region.x2)),
            int(max(region.y1 + 1, region.y2)),
        )
        patch = output.crop(box)
        radius = max(2.0, min(region.width, region.height) / 3.0)
        output.paste(patch.filter(ImageFilter.GaussianBlur(radius=radius)), box)
    return output


@dataclass
class AnonymizationResult:
    """Outcome of anonymizing one frame."""

    image: Image
    region_count: int
    # False only when anonymization could not be completed. Callers must treat
    # a false value as "do not display" rather than "no regions found"
    # (ADR-0003, fail closed).
    blurred: bool = True
    error: str | None = None


def anonymize_frame(
    image: Image,
    *,
    detector: BlurRegionDetector,
) -> AnonymizationResult:
    """Blur a frame, failing closed.

    A frame with no detected regions is still ``blurred=True``: the pass ran and
    found nothing. Only an exception produces ``blurred=False``, which excludes
    the frame from every display path. The distinction matters -- conflating
    "nothing to blur" with "blurring failed" would either hide clean frames or,
    far worse, show unprocessed ones.
    """

    try:
        regions = detector.detect(image)
        return AnonymizationResult(
            image=apply_blur(image, regions), region_count=len(regions), blurred=True
        )
    except Exception as exc:  # noqa: BLE001 - any failure must fail closed
        return AnonymizationResult(image=image, region_count=0, blurred=False, error=str(exc))


__all__ = [
    "AnonymizationResult",
    "BlurRegion",
    "BlurRegionDetector",
    "anonymize_frame",
    "apply_blur",
]
