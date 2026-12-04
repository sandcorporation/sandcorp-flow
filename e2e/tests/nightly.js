// 밤 잡 전용 시험 표식(D5) — PR 검사는 제목의 이 표식을 걸러 한 폭만 돈다(docker-compose.ci.yml 의 E2E_GREP_INVERT). 밤 워크플로(e2e-nightly.yml)가 전부 돈다.
module.exports = { NIGHTLY: ' @nightly' }
