FROM node:22-bookworm-slim AS web
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 WEB_DIST_DIR=/opt/cloudpath-web
ENV WEB_CONCURRENCY=1 DATABASE_POOL_SIZE=5 DATABASE_MAX_OVERFLOW=0
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends libcairo2 fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
COPY backend/requirements-docker.txt .
RUN pip install --no-cache-dir -r requirements-docker.txt
COPY backend/ ./
COPY --from=web /build/frontend/dist/ /opt/cloudpath-web/
EXPOSE 8080
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080}"]
