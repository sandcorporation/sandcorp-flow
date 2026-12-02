# 러너 이미지(#561): 시험이 쓰는 것은 headless chromium 하나라, 브라우저 셋이 든 공식 Playwright 이미지(압축 880MB) 대신 그것만 깐다.
# 브라우저 판은 `npm ci` 가 깐 package-lock.json 의 @playwright/test 판을 따른다(scripts/ci/check-playwright-version.sh 가 lint 에서 지킨다).
FROM node:24-bookworm-slim

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund \
 && npx playwright install --with-deps --only-shell chromium \
 && rm -rf /var/lib/apt/lists/* /root/.npm

COPY . .

CMD ["npx", "playwright", "test", "--reporter=list"]
