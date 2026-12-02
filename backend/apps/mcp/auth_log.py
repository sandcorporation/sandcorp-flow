"""MCP 토큰 거절 사유 로그(#433 덧붙임) — 거절마다 경고 한 줄.

    MCP token rejected: reason=<사유> kid=<머리 kid> alg=<머리 alg> iss=<클레임 iss> aud=<클레임 aud>

`kid`·`alg`·`iss`·`aud`는 **검증 전** 토큰에서 읽은 값이라 공격자가 정한다 — 문자열만 받고 제어 문자를 지우고 길이를 자른다.
토큰 값·서명·`sub`·이메일은 남기지 않는다(토큰은 머리와 `iss`·`aud`만 읽고 버린다). 토큰이 아예 없는 요청은 로그하지 않는다
(커넥터의 첫 요청이 늘 토큰 없이 온다).

사유는 키트 검증기의 짧은 이름(`expired`·`signature`·`audience`·`issuer`·`untrusted_issuer`·`unknown_kid`·`alg`·`typ`·`claims`·`malformed`·
`not_yet_valid`·`account`)에 맞춘다. authkit 검증기의 문구는 같은 이름으로 옮기고, 기본 스코프 부족은 `scope`다.
"""

from __future__ import annotations

import base64
import json
import logging
import re

from django.http import HttpRequest

logger = logging.getLogger(__name__)

_MAX = 100
_UNSAFE = re.compile(r"[^\x21-\x3c\x3e-\x7e]")  # 공백·`=`·제어 문자·비ASCII는 `?`로 — 값 하나가 줄이나 칸을 못 깨게

# authkit `TokenRejected` 문구(고정 문장) → 사유 이름. 모르는 문구는 `rejected`(문구를 그대로 싣지 않는다).
_AUTHKIT_REASONS = {
    "malformed token": "malformed",
    "alg must be EdDSA and kid must be present": "alg",
    "unknown kid": "unknown_kid",
    "bad signature or missing claim": "signature",
    "claim has the wrong type": "claims",
    "wrong issuer": "issuer",
    "wrong audience": "audience",
    "expired": "expired",
}


def authkit_reason(message: str) -> str:
    if message in _AUTHKIT_REASONS:
        return _AUTHKIT_REASONS[message]
    # 계정 규칙(대표·멤버 sub, 소셜 로그인 토큰 등)은 키트의 `account`와 같은 이름으로
    return "account" if message.startswith(("not ", "owner token", "unknown account")) else "rejected"


def _clean(value: object) -> str:
    if not isinstance(value, str) or not value:
        return "-"
    return _UNSAFE.sub("?", value[:_MAX])


def _segment(raw: str, index: int) -> dict[str, object]:
    parts = raw.split(".")
    if len(parts) != 3:
        return {}
    try:
        text = parts[index] + "=" * (-len(parts[index]) % 4)
        decoded = json.loads(base64.urlsafe_b64decode(text.encode()))
    except (ValueError, UnicodeDecodeError):
        return {}
    return decoded if isinstance(decoded, dict) else {}


def _audience(value: object) -> str:
    if isinstance(value, list):
        value = ",".join(item for item in value if isinstance(item, str))
    return _clean(value)


def bearer_value(request: HttpRequest) -> str | None:
    header = request.headers.get("Authorization", "")
    scheme, _, value = header.partition(" ")
    return value if scheme.lower() == "bearer" and value else None


def log_rejection(request: HttpRequest, reason: str) -> None:
    """거절 한 줄. 토큰이 없으면 아무것도 안 한다."""
    raw = bearer_value(request)
    if raw is None:
        return
    header, payload = _segment(raw, 0), _segment(raw, 1)
    logger.warning(
        "MCP token rejected: reason=%s kid=%s alg=%s iss=%s aud=%s",
        _clean(reason),
        _clean(header.get("kid")),
        _clean(header.get("alg")),
        _clean(payload.get("iss")),
        _audience(payload.get("aud")),
    )
