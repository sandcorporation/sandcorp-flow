# 기본 이미지의 Playwright 판은 package-lock.json 의 @playwright/test 판과 같아야 한다 —
# 같으면 브라우저가 이미 들어 있어 `playwright install` 이 필요 없다(scripts/ci/check-playwright-version.sh 가 lint 에서 맞춰 본다).
# 판이 어긋나면 install 이 브라우저(수백 MB)를 새 층으로 받아 PR 검사 e2e 가 gha 캐시에서 그 층을 내려받느라 느려진다(#521).
FROM mcr.microsoft.com/playwright:v1.61.0-jammy

WORKDIR /app
COPY package*.json ./
RUN npm ci

COPY . .

CMD ["npx", "playwright", "test", "--reporter=list"]
