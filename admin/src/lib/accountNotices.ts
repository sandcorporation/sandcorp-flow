/** 로그인이 막힌 사유 코드 → 안내(#575). 새로고침 뒤 로그인 화면과 다시 로그인한 뒤 화면이 같은 문장을 쓴다. */
export const ACCOUNT_BLOCKED: Record<string, string> = {
  tenant_suspended: '조직이 정지되어 로그인할 수 없습니다. 서비스 운영팀에 문의하세요.',
  membership_inactive: '이 조직에서의 팀원 자격이 중지되어 로그인할 수 없습니다. 조직 관리자에게 문의하세요.',
}
