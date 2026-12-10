FROM python:3.12-slim-bookworm
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PIP_NO_CACHE_DIR=1
# OCR: PaddleOCR (PP-OCRv5) — butuh libgomp & pustaka OpenCV. Model diunduh saat build ke /opt/paddlex
# sehingga server tidak perlu internet saat berjalan. Image amd64 & arm64 (Oracle Cloud Ampere A1).
ENV PADDLE_PDX_CACHE_HOME=/opt/paddlex PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True OCR_MODEL=mobile
RUN apt-get update && apt-get install -y --no-install-recommends \
    libgomp1 libgl1 libglib2.0-0 curl \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY app/core/ocr.py ./app/core/ocr.py
RUN mkdir -p /opt/paddlex && python -m app.core.ocr --warmup && chmod -R a+rX /opt/paddlex
COPY app ./app
COPY scripts ./scripts
COPY static ./static
RUN mkdir -p /app/data/uploads && useradd --system --uid 10001 shelter && chown -R shelter /app/data /opt/paddlex
USER shelter
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=10s --start-period=40s CMD curl -fsS http://127.0.0.1:8000/health || exit 1
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--proxy-headers", "--forwarded-allow-ips", "*"]
