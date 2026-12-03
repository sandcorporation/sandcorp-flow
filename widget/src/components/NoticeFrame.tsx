import type { CSSProperties, ReactNode } from 'react'

/**
 * 챗봇을 열 수 없을 때(없는 주소·정지·배포 전·연결 실패)도 위젯 머리말 틀 안에 안내를 둔다(#509·#511).
 * 맨 글 한 줄이면 손님은 주소가 틀렸다고 여기고, 낭독기는 제목도 상태도 모른다. 문구는 role="status"(오류는 alert) 로 한 번 읽힌다.
 */
export default function NoticeFrame({ children, tone = 'info', title = 'AI 상담' }: { children: ReactNode; tone?: 'info' | 'error'; title?: string }) {
  return (
    <div style={styles.container}>
      <header style={styles.header}>
        <div style={styles.dot} />
        <h1 style={styles.title}>{title || 'AI 상담'}</h1>
      </header>
      <div role={tone === 'error' ? 'alert' : 'status'} style={{ ...styles.body, color: tone === 'error' ? '#c53030' : '#4a5568' }}>{children}</div>
    </div>
  )
}

const styles = {
  container: { display: 'flex', flexDirection: 'column', height: '100%', background: '#fff' } as CSSProperties,
  header: {
    display: 'flex', alignItems: 'center', gap: '8px', padding: '12px 16px',
    borderBottom: '1px solid #e2e8f0', fontWeight: 600, fontSize: '15px',
  } as CSSProperties,
  title: { margin: 0, fontWeight: 600, fontSize: '15px' } as CSSProperties,
  dot: { width: '8px', height: '8px', borderRadius: '50%', background: '#a0aec0' } as CSSProperties,
  body: { flex: 1, padding: '24px 16px', fontSize: '14px', textAlign: 'center', overflowWrap: 'anywhere' } as CSSProperties,
}
