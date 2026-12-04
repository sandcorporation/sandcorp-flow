# 기본 이미지는 digest 로 고정한다(B10) — 태그 확인 왕복이 없고 기본 이미지가 바뀌어 층 캐시가 깨지지 않는다. 올릴 때는 `docker buildx imagetools inspect <태그>` 로 새 digest 를 받는다.
# 러너 이미지(#561): 시험이 쓰는 것은 headless chromium 하나라, 브라우저 셋이 든 공식 Playwright 이미지(압축 880MB) 대신 그것만 깐다.
# 브라우저 판은 `npm ci` 가 깐 package-lock.json 의 @playwright/test 판을 따른다(scripts/ci/check-playwright-version.sh 가 lint 에서 지킨다).
FROM node:24-bookworm-slim@sha256:f3690d9da7fcdea20facb2f14f08cbd0f6e442164d8b4bae44f11e850597b48f

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund \
 && npx playwright install --with-deps --only-shell chromium \
 && rm -rf /var/lib/apt/lists/* /root/.npm

COPY . .

CMD ["npx", "playwright", "test", "--reporter=list"]
