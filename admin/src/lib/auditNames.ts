/** 연결 기록 표의 화면 말(#575) — 도구 이름·연결 앱 이름의 개발 이름(create_flow·클라이언트 id)을 한국어로. 원문은 툴팁에 둔다. */
const TOOL_LABEL: Record<string, string> = {
  add_document_url: '주소로 문서 추가', approve_deploy_request: '배포 요청 승인', archive_flow: '흐름 보관', cancel_invite: '초대 취소',
  change_member_role: '팀원 역할 변경', create_flow: '흐름 만들기', deactivate_member: '팀원 내보내기', delete_document: '문서 삭제',
  delete_visitor_memory: '손님 기억 삭제', deploy_version: '버전 배포', get_flow: '흐름 읽기', get_flow_schema: '흐름 형식 읽기',
  get_session: '대화 읽기', get_session_trace: '판단 기록 읽기', get_settings: '설정 읽기', get_usage: '사용량 읽기',
  get_visitor_memory: '손님 기억 읽기', list_allowed_domains: '허용 도메인 목록 읽기', list_audit_events: '연결 기록 읽기',
  list_deploy_requests: '배포 요청 목록 읽기', list_documents: '문서 목록 읽기', list_flows: '흐름 목록 읽기', list_invites: '초대 목록 읽기',
  list_members: '팀원 목록 읽기', list_secrets: '비밀 목록 읽기', list_sessions: '대화 목록 읽기', list_tenants: '조직 목록 읽기',
  list_visitors: '손님 목록 읽기', rebuild_graph: '지식 다시 정리', refetch_document: '문서 다시 가져오기', reject_deploy_request: '배포 요청 거절',
  restore_flow: '흐름 되살리기', rollback_flow: '직전 버전으로 되돌리기', save_version: '버전 저장', search_knowledge: '지식 검색',
  set_default_flow: '기본 흐름 지정', set_deploy_approval: '배포 승인 설정', set_embed_origins: '허용 사이트 설정',
  set_flow_embed: '사이트에 붙이기 설정', set_public_flow_view: '공개 흐름 보기 설정', test_turn: '시험 대화', update_flow: '흐름 고치기',
  update_settings: '설정 바꾸기',
}
/** 모르는 도구는 원문 그대로(숨기지 않는다). */
export const toolLabel = (tool: string) => TOOL_LABEL[tool] ?? tool
/** 연결 앱은 기계 id 라 사람이 못 읽는다 — 「연결 앱 …끝 여섯 글자」(계정과 같은 꼴). 원문은 툴팁이다. */
export const clientLabel = (clientId: string) => `연결 앱 …${clientId.slice(-6)}`
