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
