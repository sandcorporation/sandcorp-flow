const { expect } = require('@playwright/test')

const API_URL = process.env.API_URL || 'http://localhost:8000'

/**
 * 방문자 쪽을 화면 없이 API 로 만든다(앞 단계는 화면이 아니라 API 로 — 3초 한도). 위젯과 같은 길:
 * SSE 연결이 세션을 만들고(connected), 메시지를 POST 하면 대화 일꾼이 답하거나 상담으로 넘긴다.
 * waitEvent(이름)은 그 이름의 이벤트가 이미 왔거나 올 때까지 기다린다(시간 추측 없음).
 */
async function openVisitor(slug, visitorId = `hitl-api-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`) {
  const ctl = new AbortController()
  const res = await fetch(`${API_URL}/api/chat/stream?slug=${slug}&visitor_id=${visitorId}`, { signal: ctl.signal })
  expect(res.status).toBe(200)
  const seen = []
  const waiters = []
  const push = (name, data) => {
    seen.push({ name, data })
    for (const w of waiters.splice(0)) w()
  }
  void (async () => {
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buf = ''
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        let i
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i)
          buf = buf.slice(i + 2)
          const name = /^event: (.+)$/m.exec(block)?.[1] ?? 'message'
          const data = /^data: (.*)$/m.exec(block)?.[1]
          push(name, data ? JSON.parse(data) : null)
        }
      }
    } catch { /* 연결을 끊는 정리 */ }
  })()
  const waitEvent = async (name) => {
    for (;;) {
      const hit = seen.find((e) => e.name === name)
      if (hit) return hit.data
      await new Promise((resolve) => waiters.push(resolve))
    }
  }
  const { session_id: sessionId } = await waitEvent('connected')
  return {
    visitorId,
    waitEvent,
    async say(content) {
      const r = await fetch(`${API_URL}/api/chat/message`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId, content }),
      })
      expect(r.ok).toBeTruthy()
    },
    close: () => ctl.abort(),
  }
}

module.exports = { openVisitor }
