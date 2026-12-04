# 기본 이미지는 digest 로 고정한다(B10) — 태그 확인 왕복이 없고 기본 이미지가 바뀌어 층 캐시가 깨지지 않는다. 올릴 때는 `docker buildx imagetools inspect <태그>` 로 새 digest 를 받는다.
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

WORKDIR /app

ENV PYTHONUNBUFFERED=1 \
    PORT=8090

COPY app.py .

EXPOSE 8090

CMD ["python", "app.py"]
