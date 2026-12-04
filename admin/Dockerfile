FROM node:20-alpine@sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293 AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# 계정 화면 주소는 빌드 때 받는다(#465) — 이미지 빌드(image.yml)가 저장소 변수 VITE_ACCOUNT_URL 을 넘긴다. 비밀이 아니다.
ARG VITE_ACCOUNT_URL=""
ENV VITE_ACCOUNT_URL=$VITE_ACCOUNT_URL
RUN npm run build

FROM alpine:3.19@sha256:6baf43584bcb78f2e5847d1de515f23499913ac9f12bdf834811a3145eb11ca1
COPY --from=build /app/dist /dist
COPY --from=build /app/runtime-config.sh /runtime-config.sh
# 산출물 복사 + 실행 env(SENTRY_DSN·SENTRY_RELEASE)로 runtime-config.js 쓰기(#308)
CMD ["sh", "/runtime-config.sh", "/output"]
