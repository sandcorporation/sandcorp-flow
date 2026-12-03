"""MCP 서버가 알리는 이름·버전·안내문. 설정(`config.settings.base`의 `SANDCORP_KIT["MCP"]`)도 읽으므로 import 부작용이 없는 잎 모듈이다."""

SERVER_INFO = {"name": "sandcorp-flow", "version": "0.1.0"}
INSTRUCTIONS = (
    "Sandcorp Flow 상담 흐름 도구. 먼저 list_tenants로 내 조직과 역할을 보고, 흐름 JSON을 쓰기 전에 "
    "get_flow_schema를 한 번 읽는다. 조직을 다루는 도구는 tenant(slug 또는 id) 인자를 받는다(소속이 하나면 생략).\n"
    "권한: 연결할 때 받는 스코프 4개(flow.read 읽기 · flow.write 편집·시험·설정·문서 URL · flow.deploy 배포·승인 · "
    "flow.admin 팀·삭제·토글)는 상한이고, 실제로 되는지는 조직 안의 역할이 정한다. 흐름 편집·배포·배포 승인·팀 관리·"
    "감사 로그 조회는 관리자만(설명 끝에 「필요 역할: 관리자」가 붙는다), 설정 수정(update_settings)과 문서 URL 등록·재수집·삭제·그래프 재빌드·방문자 기억 삭제는 "
    "팀원도 된다. 스코프가 모자라면 커넥터를 다시 연결한다.\n"
    "2단계: 설명 끝에 (2단계)가 붙은 도구는 처음 부르면 실행하지 않고 미리보기와 confirm_token을 돌려준다. "
    "미리보기를 사용자에게 그대로 보이고 확인받은 뒤에만, 같은 인자에 confirm_token을 실어 다시 부른다"
    "(5분 안, 한 번만). 사용자가 확인하지 않았으면 부르지 않는다.\n"
    "사이트에 붙이기: 흐름마다 키 주소 /chatbot/<slug>/<embed_key>/가 있고(list_flows·get_flow의 embed_path), 기본 흐름은 /chatbot/<slug>/가 돈다. "
    "set_flow_embed(켬/끔·흐름 허용 사이트)·set_default_flow·set_embed_origins(조직 허용 사이트)는 관리자·flow.deploy·2단계다. "
    "허용 사이트는 붙이기 통제이지 접근 통제가 아니다(주소를 직접 열거나 API를 부르는 것은 막지 않는다).\n"
    "비밀 값·API 키·AI 모델 공급자·알림 주소·초대 링크는 다루지 않는다. 쓰기 호출은 모두 감사 로그에 남는다."
)
