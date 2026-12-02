import os

# 인증·계정 주소는 기본값이 없다(#465) — 개발·시험은 시험 대역이 서명하는 고정 값으로 채운다(`sandcorp_authkit.testing` 의
# 가짜 인가 서버·JWKS 가 이 발급자·리소스로 토큰을 만든다 — 값이 다르면 시험 토큰이 모두 거절된다). 이미 정해 둔 환경 변수가
# 있으면 그것이 먼저다. base 를 읽기 전에 환경에 심는다(AUTH_JWKS_URL 등이 AUTH_ISSUER 에서 나온다). 같은 프로세스에서 prod
# 설정을 불러 보는 시험(test_prod_settings)도 이 값을 본다.
for _name, _fake in {
    "AUTH_ISSUER": "https://auth.sandcorp.co.kr",
    "AUTH_RESOURCE": "https://flow.sandcorp.co.kr/api",
    "AUTH_MCP_RESOURCE": "https://flow.sandcorp.co.kr/mcp",
    "AUTH_REDIRECT_URI": "https://flow.sandcorp.co.kr/api/auth/callback",
}.items():
    os.environ.setdefault(_name, _fake)

from .base import *

DEBUG = True
ALLOWED_HOSTS = ["*"]

# dev에서만 플랫폼 기본 Provider(OpenRouter LLM + ollama 임베딩) 폴백을 허용한다.
PLATFORM_DEFAULT_PROVIDERS_ENABLED = True
# dev·test의 내부 호스트(fake-llm·ollama·로컬 시험 서버)를 테넌트 URL로 쓸 수 있게 한다(#108). 운영은 prod.py에서 False.
OUTBOUND_PRIVATE_ALLOWED = True

# pytest-xdist 일꾼마다 Redis 논리 DB 를 갈라 키·구독이 섞이지 않게 한다(#521): gw0→0, gw1→1 …(Redis 기본 16개).
# 환경 변수도 같이 바꿔 settings 를 거치지 않고 os.environ 으로 읽는 시험·자식 프로세스도 같은 DB 를 본다.
_xdist_worker = os.environ.get("PYTEST_XDIST_WORKER", "")
if _xdist_worker.startswith("gw") and _xdist_worker[2:].isdigit():
    import re as _re

    REDIS_URL = _re.sub(r"/\d+$", "", REDIS_URL) + f"/{int(_xdist_worker[2:]) % 16}"
    CELERY_BROKER_URL = REDIS_URL
    CELERY_RESULT_BACKEND = REDIS_URL
    os.environ["REDIS_URL"] = REDIS_URL
