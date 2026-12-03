"""운영 부팅 때 있어야 하는 환경 변수(#465).

인증 서비스 주소·리소스·리다이렉트는 환경마다 다르고 기본값이 없다 — 빠진 배포가 조용히 다른 환경(운영) 값을 쓰지 않게
`prod.py` 가 설정을 읽을 때 한꺼번에 확인해 이름만 알려 주고 멈춘다(값은 로그에 찍지 않는다). 개발·시험 설정(`dev.py`)은
같은 이름에 가짜 값을 채운다.
"""
from collections.abc import Mapping

from django.core.exceptions import ImproperlyConfigured

# AUTH_JWKS_URL·AUTH_AUTHORIZE_URL·AUTH_TOKEN_URL 은 AUTH_ISSUER 에서 나오고(따로 덮을 수 있다), 나머지 AUTH_* 는 비어도 안전한 값이다.
REQUIRED_ENV = ("AUTH_ISSUER", "AUTH_RESOURCE", "AUTH_MCP_RESOURCE", "AUTH_REDIRECT_URI")


def missing_required_env(environ: Mapping[str, str], names: tuple[str, ...] = REQUIRED_ENV) -> list[str]:
    """비었거나 없는 필수 변수 이름들(공백만 있는 값도 비었다고 본다)."""
    return [name for name in names if not (environ.get(name) or "").strip()]


def check_required_env(environ: Mapping[str, str], names: tuple[str, ...] = REQUIRED_ENV) -> None:
    missing = missing_required_env(environ, names)
    if missing:
        raise ImproperlyConfigured(
            "필수 환경 변수가 비어 있습니다: " + ", ".join(missing) + " — 운영 .env 에 넣어야 부팅합니다(docs/deployment.md)."
        )
