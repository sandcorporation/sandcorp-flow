# 기본 이미지는 digest 로 고정한다(B10) — 올릴 때는 `docker buildx imagetools inspect <태그> --format '{{.Manifest.Digest}}'` 로 새 digest 를 받는다.
FROM python:3.14-slim@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604

ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    libpq-dev \
    git \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
# sandcorp-authkit은 공개 저장소 sandcorp-auth에서 git+https로 받는다(인증 없음, #320).
# pip 대신 uv 로 푼다(#686): 의존성 해석·설치가 몇 배 빠르다. 바이트코드는 pip 처럼 미리 컴파일하고, uv 는 같은 층에서 지운다.
RUN pip install --no-cache-dir uv==0.13.12 \
    && uv pip install --system --no-cache --compile-bytecode -r requirements.txt \
    && pip uninstall -y uv

COPY . .

EXPOSE 8000
