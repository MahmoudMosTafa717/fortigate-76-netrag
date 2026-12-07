# Multi-stage Production Dockerfile for FortiGate 7.6 NetRAG
# Ships with the pre-baked 5.47 MB corpus + vector embeddings for sub-second cold boot.

FROM node:22-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package.json ./
RUN npm install --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000

WORKDIR /app

# Install Python dependencies
COPY requirements.txt ./
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

# Copy backend code, pre-baked index, and built React SPA
COPY backend/ ./backend/
COPY data/corpus_v1.json ./data/corpus_v1.json
COPY data/embeddings_v1.npz ./data/embeddings_v1.npz
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

# Include the source PDF if present in build context; if missing or a Git LFS pointer (and BUNDLE_PDF=1),
# fetch the 61 MB PDF at cloud datacenter speed so live page/diagram previews work immediately.
ARG BUNDLE_PDF=1
COPY .gitattributes FortiGate* ./
RUN if [ "$BUNDLE_PDF" = "1" ]; then \
      python -c "import pathlib, urllib.request; p = pathlib.Path('FortiGate 7.6(1).pdf'); url = 'https://media.githubusercontent.com/media/MahmoudMosTafa717/fortigate-76-netrag/main/FortiGate%207.6(1).pdf'; (not p.exists() or p.stat().st_size < 4096) and urllib.request.urlretrieve(url, str(p)); print('PDF ready, bytes:', p.stat().st_size if p.exists() else 0)"; \
    fi

# Ensure writable data directories for page cache and user uploads
RUN mkdir -p /app/data/uploads /app/data/page_cache && \
    useradd -m -u 1000 appuser && \
    chown -R appuser:appuser /app

USER appuser
EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:' + __import__('os').environ.get('PORT', '8000') + '/api/health')"

CMD ["sh", "-c", "uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
