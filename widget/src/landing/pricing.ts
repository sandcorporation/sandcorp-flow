// 공개 페이지(랜딩·이용약관)의 요금 안내 문구 — 한 곳. 어드민 요금 화면도 같은 문구를 쓴다(admin/src/lib/pricing.ts,
// 두 파일의 아래 줄이 같은지는 scripts/test-shared-constants.sh 가 지킨다). 문구를 바꿀 때는 두 파일을 함께 고친다(#470).
// 두 숫자는 서버 설정의 기본값과 같다(backend/config/settings/base.py 의 TRY_SESSION_TURNS·TRIAL_TURNS) — 같은지도 같은 스크립트가 본다(#510).
export const TRY_TURNS = 20
export const TRIAL_TURNS = 200
export const PRICING_NOTICE = `가입 전 체험 ${TRY_TURNS}번 · 가입 뒤 플랫폼 AI 대화 ${TRIAL_TURNS}번 무료 · 그 뒤 AI 모델 키(OpenAI 등)를 넣어 쓰며 사용료는 공급자에 직접 냅니다`
