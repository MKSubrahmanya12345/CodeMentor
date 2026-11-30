FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update && \
    apt-get install -y --no-install-recommends git ca-certificates && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /srv/backend

COPY requirements.txt ./
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir semgrep -r requirements.txt

COPY app ./app

RUN useradd -m -u 1001 repomind && \
    mkdir -p /data/workspaces /data/db && \
    chown -R repomind:repomind /srv/backend /data

USER repomind

ENV WORKSPACES_DIR=/data/workspaces \
    DB_PATH=/data/db/repomind.db \
    PORT=8000

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
