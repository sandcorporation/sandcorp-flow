// 어드민 요금 화면의 요금 문구(라벨·값·툴팁, #551) — 랜딩·이용약관(widget/src/landing/pricing.ts)과 같은 문구(#470).
// 두 파일의 아래 줄이 같은지는 scripts/test-shared-constants.sh 가 지킨다. 바꿀 때는 두 파일을 함께 고친다.
// 두 숫자는 서버 설정의 기본값과 같다(backend/config/settings/base.py 의 TRY_SESSION_TURNS·TRIAL_TURNS) — 같은지도 같은 스크립트가 본다(#510).
export const TRY_TURNS = 20
export const TRIAL_TURNS = 200
export const SERVICE_FEE = '출시 때 안내'
export const TEST_CHAT_DEDUCT_TIP = '시험 대화도 이 횟수에서 차감됩니다'
export const PRICING_ROWS: { label: string; value: string; tip?: string }[] = [{ label: '서비스 이용료', value: SERVICE_FEE }, { label: '가입 전 체험', value: `${TRY_TURNS}번` }, { label: '무료 AI 대화', value: `${TRIAL_TURNS}번(가입 때 한 번)`, tip: TEST_CHAT_DEDUCT_TIP }, { label: '무료 대화 뒤', value: 'AI 모델 키(OpenAI 등)를 넣어 쓰며 사용료는 공급자에 직접 냅니다' }]
// 남은 무료 대화 값의 라벨(설정·상단 띠·시험 대화·사용량) — 어드민에만 있다.
export const REMAINING_FREE_LABEL = '남은 무료 대화'
