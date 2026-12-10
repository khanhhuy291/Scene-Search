# syntax=docker/dockerfile:1.7
FROM python:3.11.18-slim@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34

WORKDIR /app

# Note for macOS: Docker Desktop cannot pass the Metal (MPS) device into a
# container, so a containerized worker falls back to CPU and runs roughly ten
# times slower. On a Mac, run the backing services with `make docker-infra` and
# the worker natively with `make worker` (ADR-0001).
ARG EXTRAS=""
ARG RUNTIME_CONSTRAINTS="requirements.worker.constraints"

# Triton may compile CUDA kernels at runtime.
RUN case ",${EXTRAS}," in \
        *,ml,*) apt-get update \
            && apt-get install -y --no-install-recommends build-essential libgl1 libglib2.0-0 \
            && rm -rf /var/lib/apt/lists/* ;; \
        *,privacy,*) apt-get update \
            && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 \
            && rm -rf /var/lib/apt/lists/* ;; \
    esac

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    HF_HOME=/home/appuser/.cache/huggingface \
    HUGGINGFACE_HUB_CACHE=/home/appuser/.cache/huggingface/hub

COPY pyproject.toml /app/
COPY requirements.*.constraints /app/
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install -c "${RUNTIME_CONSTRAINTS}" pip setuptools wheel \
    && if [ -n "${EXTRAS}" ]; then \
        pip install --no-build-isolation --report runtime-install.json -c "${RUNTIME_CONSTRAINTS}" -e ".[${EXTRAS}]"; \
    else \
        pip install --no-build-isolation --report runtime-install.json -c "${RUNTIME_CONSTRAINTS}" -e .; \
    fi \
    && pip check

COPY . /app
RUN pip install --no-build-isolation --no-deps . \
    && python scripts/check_ml_runtime.py --constraints "${RUNTIME_CONSTRAINTS}" \
    && useradd --create-home --uid 10001 appuser \
    && mkdir -p /home/appuser/.cache/huggingface /home/appuser/.cache/scenesearch/privacy \
    && chown -R appuser:appuser /home/appuser/.cache \
    && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health')" || exit 1

CMD ["sh", "-c", "exec uvicorn api.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
