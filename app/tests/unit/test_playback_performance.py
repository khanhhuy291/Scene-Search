"""Playback batching preserves every frame, timestamps and privacy failures."""

import sys
from types import SimpleNamespace
from unittest.mock import Mock

import av
import pytest
from PIL import Image

from core.config import VideoSettings
from ml.anonymize import BlurRegion
from ml.yolo_privacy import YOLOPrivacyDetector
from pipelines.ingestion.playback_encoder import write_anonymized_playback


def source_video(path):
    with av.open(str(path), "w") as output:
        stream = output.add_stream("libx264", rate=10)
        stream.width, stream.height = 64, 48
        stream.pix_fmt = "yuv420p"
        for i in range(5):
            with Image.new("RGB", (64, 48), (i * 40, 80, 120)) as image:
                output.mux(stream.encode(av.VideoFrame.from_image(image)))
        output.mux(stream.encode())


def test_playback_batch_preserves_tail_timeline_and_records_timers(tmp_path):
    source = tmp_path / "source.mp4"
    destination = tmp_path / "output.mp4"
    source_video(source)
    sizes, updates = [], []

    class Detector:
        batch_size = 2
        device = "cuda:0"

        def detect_batch(self, images):
            sizes.append(len(images))
            return [[BlurRegion(0, 0, 32, 32, "face")] for image in images]

    write_anonymized_playback(
        source,
        destination,
        Detector(),
        VideoSettings(),
        on_progress=lambda stage, **details: updates.append(details),
    )
    assert sizes == [2, 2, 1]
    with av.open(str(destination)) as playback:
        assert [round(frame.time * 1000) for frame in playback.decode(video=0)] == [
            0,
            100,
            200,
            300,
            400,
        ]
    assert updates[-1]["playback_verified_frames"] == 5
    for phase in ("decode", "conversion", "detection", "blur_resize", "encode", "verification"):
        assert updates[-1][f"playback_{phase}_duration_ms"] > 0
    assert updates[0]["privacy_device"] == "cuda:0"


def test_playback_rejects_incomplete_privacy_batch(tmp_path):
    source = tmp_path / "source.mp4"
    source_video(source)
    detector = SimpleNamespace(batch_size=2, detect_batch=lambda images: [[]])
    with pytest.raises(ValueError, match="incomplete playback batch"):
        write_anonymized_playback(source, tmp_path / "bad.mp4", detector, VideoSettings())


def build_detector(tmp_path, monkeypatch, free_mb=2800, **kwargs):
    model = Mock()
    model.names = {0: "face", 1: "license_plate"}
    model.predict.side_effect = lambda images, **kw: [
        SimpleNamespace(
            boxes=SimpleNamespace(
                xyxy=SimpleNamespace(tolist=lambda: [[1, 1, 8, 8]]),
                cls=SimpleNamespace(tolist=lambda: [0]),
            )
        )
        for image in images
    ]
    cuda = SimpleNamespace(
        is_available=lambda: True,
        mem_get_info=lambda: (free_mb * 1024**2, 8 * 1024**3),
        empty_cache=Mock(),
    )
    monkeypatch.setitem(sys.modules, "torch", SimpleNamespace(cuda=cuda))
    monkeypatch.setitem(sys.modules, "ultralytics", SimpleNamespace(YOLO=lambda *a, **kw: model))
    weights = tmp_path / "privacy.pt"
    weights.touch()
    detector = YOLOPrivacyDetector(weights, confidence=0.25, image_size=960, **kwargs)
    return detector, model


@pytest.mark.parametrize("free_mb,device,batch", [(2800, "cuda:0", 2), (500, "cpu", 1)])
def test_auto_device_checks_free_memory(tmp_path, monkeypatch, free_mb, device, batch):
    detector, model = build_detector(tmp_path, monkeypatch, free_mb)
    assert (detector.device, detector.batch_size) == (device, batch)
    with Image.new("RGB", (16, 16)) as image:
        assert len(detector.detect_batch([image, image])) == 2
    assert model.predict.call_args.kwargs["device"] == device


def test_cuda_oom_retries_every_frame_and_falls_back_to_cpu(tmp_path, monkeypatch):
    detector, model = build_detector(tmp_path, monkeypatch)
    success = model.predict.side_effect
    calls = []

    def predict(images, **kwargs):
        calls.append((kwargs["device"], len(images)))
        if kwargs["device"].startswith("cuda"):
            raise RuntimeError("CUDA out of memory")
        return success(images, **kwargs)

    model.predict.side_effect = predict
    with Image.new("RGB", (16, 16)) as image:
        regions = detector.detect_batch([image, image])
    assert len(regions) == 2 and all(len(result) == 1 for result in regions)
    assert calls == [("cuda:0", 2), ("cuda:0", 1), ("cpu", 1), ("cpu", 1)]
    assert detector.device == "cpu" and detector.batch_size == 1 and detector.fallbacks == 2


def test_detector_failure_and_missing_results_are_not_suppressed(tmp_path, monkeypatch):
    detector, model = build_detector(tmp_path, monkeypatch)
    with Image.new("RGB", (16, 16)) as image:
        model.predict.side_effect = RuntimeError("invalid checkpoint")
        with pytest.raises(RuntimeError, match="invalid checkpoint"):
            detector.detect_batch([image])
        model.predict.side_effect = lambda *a, **kw: []
        with pytest.raises(ValueError, match="incomplete batch"):
            detector.detect_batch([image])


def test_auto_survives_cuda_initialization_failure_but_explicit_cuda_rejects_it(
    tmp_path, monkeypatch
):
    build_detector(tmp_path, monkeypatch)
    cuda = sys.modules["torch"].cuda
    cuda.mem_get_info = Mock(side_effect=RuntimeError("CUDA unknown error"))
    weights = tmp_path / "privacy.pt"
    detector = YOLOPrivacyDetector(weights, confidence=0.25, image_size=960)
    assert detector.device == "cpu"
    assert detector.device_reason == "CUDA initialization failed"
    with pytest.raises(ValueError, match="CUDA unavailable"):
        YOLOPrivacyDetector(weights, confidence=0.25, image_size=960, device="cuda")
