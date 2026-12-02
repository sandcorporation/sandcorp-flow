FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# 계정 화면 주소는 빌드 때 받는다(#465) — 이미지 빌드(image.yml)가 저장소 변수 VITE_ACCOUNT_URL 을 넘긴다. 비밀이 아니다.
ARG VITE_ACCOUNT_URL=""
ENV VITE_ACCOUNT_URL=$VITE_ACCOUNT_URL
RUN npm run build

FROM alpine:3.19
COPY --from=build /app/dist /dist
COPY --from=build /app/runtime-config.sh /runtime-config.sh
# 산출물 복사 + 실행 env(SENTRY_DSN·SENTRY_RELEASE)로 runtime-config.js 쓰기(#308)
CMD ["sh", "/runtime-config.sh", "/output"]
