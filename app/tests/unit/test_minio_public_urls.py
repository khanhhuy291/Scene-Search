"""Public presigned hosts must be signed, not rewritten after signing."""

from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit

import pytest

from core.config import MinIOSettings
from infrastructure.minio import MinIOStorage, RestrictedObjectError


def storage(**overrides):
    settings = MinIOSettings(
        endpoint="minio:9000",
        secure=False,
        region="us-east-1",
        access_key="test-access",
        secret_key="test-secret",
        **overrides,
    )
    result = MinIOStorage(settings, bucket=settings.raw_bucket, servable=False)
    result.ensure_bucket = Mock()
    return result


def test_upload_is_signed_for_public_host_without_changing_internal_client():
    raw = storage(public_endpoint="localhost:9000", public_secure=False)
    url = raw.get_presigned_upload_url("test.mp4")
    assert urlsplit(url).netloc == "localhost:9000"
    assert urlsplit(url).scheme == "http"
    assert urlsplit(url).path == "/scenesearch-raw/test.mp4"
    assert parse_qs(urlsplit(url).query)["X-Amz-SignedHeaders"] == ["host"]
    assert "minio:9000" not in url
    raw.ensure_bucket.assert_called_once()
    assert raw.client is not raw.signing_client
    # The existing SDK client remains the internal transfer client.
    assert raw.client.presigned_put_object("scenesearch-raw", "test.mp4").startswith(
        "http://minio:9000/"
    )
    with pytest.raises(RestrictedObjectError):
        raw.get_presigned_url("test.mp4")


def test_public_https_is_independent_from_internal_http():
    raw = storage(public_endpoint="storage.example.test", public_secure=True)
    assert raw.get_presigned_upload_url("test.mp4").startswith("https://storage.example.test/")
    assert raw.client.presigned_put_object("scenesearch-raw", "test.mp4").startswith(
        "http://minio:9000/"
    )


def test_no_public_override_preserves_existing_endpoint():
    raw = storage(public_endpoint=None)
    assert raw.signing_client is raw.client
    assert raw.get_presigned_upload_url("test.mp4").startswith("http://minio:9000/")


def test_public_signing_never_queries_public_address_for_bucket_region(monkeypatch):
    raw = storage(public_endpoint="unreachable-public.example.test")
    monkeypatch.setattr(
        raw.signing_client, "_url_open", Mock(side_effect=AssertionError("network lookup"))
    )
    assert "X-Amz-Signature=" in raw.get_presigned_upload_url("test.mp4")
