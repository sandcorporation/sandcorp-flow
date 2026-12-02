import SiteFooter from './SiteFooter'
import FlowMark from './FlowMark'
import ThemeToggle from './ThemeToggle'
import { BUSINESS } from './business'
import { PRICING_ROWS } from './pricing'

// 이용약관 — 표준 템플릿. 시행 전 법률 검토 권장.
export default function Terms() {
  return (
    <div className="landing">
      <header className="doc-header">
        <div className="container doc-head-inner"><a href="/" className="doc-home">← <FlowMark />Sandcorp Flow</a><ThemeToggle /></div>
      </header>
      <main className="container doc">
        <h1>이용약관</h1>
        <p className="doc-meta">시행일: 2026. 6. 24.</p>
        <p className="doc-note">본 약관은 표준 템플릿이며, 실제 시행 전 법률 전문가의 검토를 권장합니다.</p>

        <h2>제1조 (목적)</h2>
        <p>본 약관은 {BUSINESS.name}(이하 ‘회사’)가 제공하는 AI 챗봇 서비스(이하 ‘서비스’)의 이용 조건과 절차, 회사와 이용자의 권리·의무를 규정함을 목적으로 합니다.</p>

        <h2>제2조 (정의)</h2>
        <ul>
          <li>‘이용자’란 본 약관에 따라 서비스를 이용하는 고객사 및 그 이용자를 말합니다.</li>
          <li>‘방문자’란 고객사가 노출한 챗봇과 대화하는 최종 사용자를 말합니다.</li>
        </ul>

        <h2>제3조 (약관의 효력 및 변경)</h2>
        <p>본 약관은 서비스 화면에 게시함으로써 효력이 발생합니다. 회사는 관련 법령을 위반하지 않는 범위에서 약관을 변경할 수 있으며, 변경 시 적용일자를 명시하여 공지합니다.</p>

        <h2>제4조 (서비스의 제공 및 변경)</h2>
        <p>회사는 챗봇 응답, 올린 문서로 답하기, 사람 상담 연결 등 서비스를 제공합니다. 운영상·기술상 필요에 따라 서비스의 내용을 변경하거나 중단할 수 있습니다.</p>

        <h2>제5조 (서비스 이용 및 중단)</h2>
        <p>이용자는 관련 법령과 본 약관을 준수하여 서비스를 이용해야 합니다. 천재지변, 시스템 점검, 제3자 제공 서비스 장애 등의 사유로 서비스가 일시 중단될 수 있습니다.</p>

        <h2>제6조 (이용자의 의무)</h2>
        <p>이용자는 타인의 권리를 침해하거나 법령에 위반되는 정보를 업로드·전송해서는 안 되며, 서비스의 정상 운영을 방해하는 행위를 해서는 안 됩니다.</p>

        <h2>제7조 (콘텐츠의 권리)</h2>
        <p>이용자가 업로드한 문서·데이터의 권리는 이용자에게 있으며, 회사는 서비스 제공 목적 범위 내에서만 이를 처리합니다.</p>

        <h2>제8조 (책임의 한계)</h2>
        <p>AI가 생성하는 답변은 부정확하거나 불완전할 수 있으며, 회사는 답변의 정확성·신뢰성을 보증하지 않습니다. 이용자는 중요한 의사결정 전 답변 내용을 별도로 확인해야 합니다.</p>

        <h2>제9조 (요금)</h2>
        <ul>
          {PRICING_ROWS.map(row => <li key={row.label}>{row.label}: {row.value}{row.tip && `. ${row.tip}.`}</li>)}
        </ul>

        <h2>제10조 (분쟁 해결 및 준거법)</h2>
        <p>본 약관은 대한민국 법령에 따라 해석되며, 서비스 이용과 관련한 분쟁은 회사 소재지를 관할하는 법원을 제1심 관할 법원으로 합니다. 문의: {BUSINESS.email}</p>
      </main>
      <SiteFooter />
    </div>
  )
}
