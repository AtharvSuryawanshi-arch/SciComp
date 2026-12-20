# Build context is the repository root.
FROM python:3.12-slim AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1

WORKDIR /app/api

RUN useradd --create-home --uid 10001 app

FROM base AS dev

COPY api/requirements.txt api/requirements-dev.txt ./
RUN pip install --no-cache-dir -r requirements-dev.txt

COPY api/ ./
COPY shared /app/shared
RUN chown -R app:app /app

USER app
EXPOSE 8000

CMD ["gunicorn", "config.wsgi:application", "--bind", "0.0.0.0:8000", "--workers", "3", "--access-logfile", "-", "--error-logfile", "-", "--timeout", "60"]

FROM base AS prod

COPY api/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY api/ ./
COPY shared /app/shared
RUN chown -R app:app /app

USER app
EXPOSE 8000

ENV DEBUG=False

CMD ["gunicorn", "config.wsgi:application", "--bind", "0.0.0.0:8000", "--workers", "3", "--access-logfile", "-", "--error-logfile", "-", "--timeout", "60"]

