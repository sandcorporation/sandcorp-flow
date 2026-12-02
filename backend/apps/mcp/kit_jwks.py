"""키트 관문이 `AUTH_JWKS_URL`을 가져올 수 있는지 보는 것(`FLOW_MCP_TOKEN=kit` 전환 전 확인, #428).

키트 검증기는 JWKS를 관문 전송기로만 받는다(`sandcorp_kit.auth.outbound.jwks_transmitter`): JWKS 주소가 issuer와 같은 출처면 그 출처만
허용하는 전송기(사설 주소 허용, 리다이렉트를 따라가지 않음), 다른 출처면 공용 전송기(https 443만, 사설 주소 거부)다.
못 받으면 정상 토큰도 401이라, 같은 전송으로 한 번 받아 보는 함수와 설정만 보고 미리 경고하는 검사를 둔다.
"""

from __future__ import annotations

from django.conf import settings
from django.core.checks import CheckMessage, Warning, register

from sandcorp_kit.auth.jwks import usable_keys
from sandcorp_kit.auth.outbound import jwks_transmitter, read_json
from sandcorp_kit.core.outbound import OutboundRefused
from sandcorp_kit.core.outbound.address import parse
from sandcorp_kit.core.outbound.errors import OutboundFailed


class JwksProbeError(Exception):
    """키트 관문으로 JWKS를 못 받았다. 메시지는 사람이 읽는 이유(토큰·비밀 없음)."""


def probe() -> list[str]:
    """`AUTH_JWKS_URL`을 키트 전송으로 새로 받아 쓸 수 있는 키의 `kid`들을 돌려준다. 못 받으면 `JwksProbeError`."""
    url, issuer = settings.AUTH_JWKS_URL, settings.AUTH_ISSUER
    try:
        reply = jwks_transmitter(url, issuer).fetch(url, headers={"Accept": "application/json"})
        keys = usable_keys(read_json(reply))
    except OutboundRefused as exc:
        raise JwksProbeError(f"키트 관문이 거부했다({exc.reason})") from exc
    except OutboundFailed as exc:
        raise JwksProbeError(f"받기에 실패했다({exc.stage}{'/' + exc.reason if exc.reason else ''})") from exc
    except ValueError as exc:
        raise JwksProbeError(f"JWKS 응답이 이상하다: {exc}") from exc
    if not keys:
        raise JwksProbeError("쓸 수 있는 키가 없다(EdDSA·RS256 서명용 키만 센다)")
    return sorted(keys)


def _origin(url: str) -> str | None:
    """키트 관문이 보는 출처(소문자·기본 포트 보정). 관문이 해석하지 못하는 주소면 None."""
    try:
        return parse(url).origin
    except OutboundRefused:
        return None


@register()
def check_jwks_origin(app_configs: object = None, **kwargs: object) -> list[CheckMessage]:
    """키트 검증기를 쓰는데 JWKS 주소가 issuer와 다른 출처이거나 관문이 해석하지 못하는 주소면 경고 — 공용 전송기라 https 443·공용 주소만 받는다."""
    if getattr(settings, "FLOW_MCP_TOKEN", "kit") != "kit":
        return []
    jwks_origin, issuer_origin = _origin(settings.AUTH_JWKS_URL), _origin(settings.AUTH_ISSUER)
    if jwks_origin is not None and jwks_origin == issuer_origin:
        return []
    return [
        Warning(
            "AUTH_JWKS_URL 이 AUTH_ISSUER 와 다른 출처이거나 키트 관문이 해석하지 못하는 주소다 — 키트 관문은 공용 전송기로 받아 https 443·공용 주소만 되고, 못 받으면 정상 토큰도 401이다",
            hint="전환 전에 `python manage.py check_mcp_jwks` 로 운영 네트워크에서 받아 본다. 이상하면 FLOW_MCP_TOKEN=authkit",
            id="flow_mcp.W001",
        )
    ]
