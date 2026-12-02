// 로그인해 있던 세션을 서버가 끝냈을 때(access 401 → refresh 401) 로그인 화면 위에 남는 알림(#477).
// 서버는 refresh 거절에 사유를 주지 않는다 — 만료·다른 기기 로그아웃·조직 정지를 구별하지 못하므로 가능한 사유를 함께 적는다.
// 서버가 사유 코드를 주면(조직 정지·팀원 비활성, #489) 그 사유를 말한다.
const REASON: Record<string, string> = {
  tenant_suspended: '조직이 정지되어 로그인이 끝났습니다. 조직 관리자(대표)에게 문의하세요.',
  membership_inactive: '이 조직에서의 팀원 자격이 중지되어 로그인이 끝났습니다. 조직 관리자에게 문의하세요.',
}
export default function SessionEndedNotice({ reason }: { reason?: string }) {
  const specific = reason ? REASON[reason] : undefined
  return (
    <div className="border-b-2 border-destructive bg-background px-4 py-3 text-center text-foreground">
      <p role="alert" className="text-sm text-destructive">
        {specific ?? '로그인이 끝났습니다. 로그인 시간이 지났거나, 다른 기기에서 로그아웃했거나, 조직이 정지됐을 수 있습니다. 다시 로그인해도 들어갈 수 없으면 조직 관리자에게 문의하세요.'}
      </p>
    </div>
  )
}
