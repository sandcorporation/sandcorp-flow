// admin 의 index.html 은 Google Fonts 를 불러온다. 시험마다 새 컨텍스트라 캐시가 없어 화면을 열 때마다 CSS·글꼴 수십 개를
// 인터넷에서 다시 받았고(화면 로드 850ms → 막으면 245ms), 시험 시간이 외부 망에 달렸다. e2e 브라우저는 그 두 호스트를 이름 풀이에서 끊는다.
// --host-resolver-rules 는 한 번만 듣는다 — 다른 MAP 이 필요한 스펙은 이 값에 이어 붙인다.
const NO_EXTERNAL_FONTS = 'MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND'

module.exports = { NO_EXTERNAL_FONTS, NO_EXTERNAL_FONTS_ARG: `--host-resolver-rules=${NO_EXTERNAL_FONTS}` }
