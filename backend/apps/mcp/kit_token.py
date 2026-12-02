"""MCP Bearer 검증을 키트 `validate_access_token`으로 하는 경로(#428 F03, F10에서 유일한 경로).

응답은 authkit 검증기를 쓰던 때와 같은 상태·머리다(`deny()`). 본문은 401·`flow.read` 없는 403 모두 한국어 안내가 든 JSON-RPC 오류다(#566, #594). 키트가 모르는 flow 쪽 규칙(`scope` 클레임이 문자열,
`amr` 모양, 대표·멤버 계정 규칙)은 키트 확장 검사(`register_check`)로 더하고, 결과는 authkit `AccessToken`으로 바꿔 뷰에 돌려준다 —
뒤 단계(엔진·도구)는 키트 `AccessToken`을 보지 않는다. 거부는 모두 authkit 예외로 바꿔 던져 뷰가 기존 `deny()`로 응답한다.
키트의 `reject()`·보안 기록은 부르지 않는다. authkit 검증기와 달리 키트는 `nbf`와 신뢰 발급자의 `typ` 헤더도 본다.
"""

from __future__ import annotations

import json
from types import MappingProxyType

from asgiref.sync import sync_to_async
from django.conf import settings
from django.core.exceptions import RequestDataTooBig
from django.http import HttpRequest, HttpResponse, JsonResponse

from apps.mcp import auth_log
from apps.tenants import authkit
from sandcorp_authkit.django import AuthNotConfigured, MissingToken, bearer_token, deny
from sandcorp_authkit.resource import metadata_url
from sandcorp_authkit.tokens import AccessToken, InsufficientScope, TokenRejected, is_via_social
from sandcorp_kit.auth import tokens as kit_tokens
from sandcorp_kit.mcp import conf as kit_mcp_conf
from sandcorp_kit.mcp.protocol import FORBIDDEN
from sandcorp_kit.mcp.protocol import error as kit_error

BASE_SCOPE = "flow.read"
UNAUTHORIZED = -32001  # JSON-RPC 오류 코드 — 403 의 FORBIDDEN(-32003)과 짝
UNAUTHORIZED_MESSAGE = "로그인이 필요하거나 만료됐습니다. 다시 연결해 주세요."


def flow_account_check(access: kit_tokens.AccessToken) -> None:
    """키트가 통과시킨 토큰에 flow 규칙을 더 건다 — authkit 검증기가 하던 일과 같다. 거부는 키트 `TokenRejected("account")`."""
    claims = access.claims
    if not isinstance(claims.get("scope"), str):
        raise kit_tokens.TokenRejected("account")  # authkit 은 scope 클레임을 필수·문자열로 본다(키트는 없으면 빈 집합)
    amr = claims.get("amr", [])
    if not isinstance(amr, list) or not all(isinstance(value, str) for value in amr):
        raise kit_tokens.TokenRejected("account")
    try:
        authkit.account_rule()(MappingProxyType(dict(claims)))
    except TokenRejected as exc:
        raise kit_tokens.TokenRejected("account") from exc


def register() -> None:
    kit_tokens.register_check(flow_account_check)


def to_authkit(access: kit_tokens.AccessToken) -> AccessToken:
    claims = access.claims
    scope = claims["scope"]
    acct = claims.get("acct")
    assert isinstance(scope, str)  # flow_account_check 가 보장
    return AccessToken(
        sub=access.sub,
        client_id=access.client_id,
        scopes=frozenset(scope.split(" ")) - {""},  # authkit 과 같은 쪼개기
        jti=access.jti,
        iat=access.iat,
        exp=access.exp,
        acct=acct if isinstance(acct, str) else None,
        via_social=is_via_social(claims),
    )


async def authenticate_kit(request: HttpRequest) -> AccessToken | HttpResponse:
    """Bearer 검증(키트) → authkit `AccessToken`, 거부면 기존과 같은 응답."""
    resource = settings.AUTH_MCP_RESOURCE
    if not (settings.AUTH_ISSUER and resource):
        return deny(request, AuthNotConfigured("issuer and audience must be set"), resource_metadata_url="")
    metadata = metadata_url(resource)
    try:
        raw = bearer_token(request)
        # JWKS 조회가 동기 HTTP라 스레드에서 돈다(지금과 같은 경계).
        access = await sync_to_async(kit_tokens.validate_access_token)(raw, audience=resource)
        token = to_authkit(access)
        if BASE_SCOPE not in token.scopes:
            raise InsufficientScope(BASE_SCOPE)
    except kit_tokens.TokenRejected as exc:
        auth_log.log_rejection(request, exc.reason)
        return _unauthorized(request, deny(request, TokenRejected(exc.reason), resource_metadata_url=metadata))
    except InsufficientScope as exc:
        auth_log.log_rejection(request, "scope")
        return _insufficient_base_scope(request, deny(request, exc, resource_metadata_url=metadata))
    except MissingToken as exc:
        return _unauthorized(request, deny(request, exc, resource_metadata_url=metadata))
    return token


def _request_id(request: HttpRequest) -> object:
    """거부 답에 되돌려 줄 JSON-RPC id — 못 읽으면(배치·깨진 본문·너무 큰 본문) None."""
    length = request.META.get("CONTENT_LENGTH") or "0"
    if length.isdecimal() and int(length) > kit_mcp_conf.MAX_BODY:
        return None
    try:
        payload = json.loads(request.body)
    except (ValueError, RequestDataTooBig):
        return None
    request_id = payload.get("id") if isinstance(payload, dict) else None
    return request_id if isinstance(request_id, (str, int)) else None


def _unauthorized(request: HttpRequest, denied: HttpResponse) -> HttpResponse:
    """401 — 본문은 영어 한 단어 대신 한국어 안내(JSON-RPC 오류 꼴, 코드는 `data.error`). 상태와 `WWW-Authenticate` 는 `deny()` 것 그대로다."""
    answer = JsonResponse(
        kit_error(_request_id(request), UNAUTHORIZED, UNAUTHORIZED_MESSAGE, {"error": "unauthorized"}),
        status=401,
        json_dumps_params={"ensure_ascii": False},
    )
    answer["WWW-Authenticate"] = denied["WWW-Authenticate"]
    return answer


def _insufficient_base_scope(request: HttpRequest, denied: HttpResponse) -> HttpResponse:
    """`flow.read` 가 없는 토큰(#566) — 도구 스코프 거부(`insufficient_scope`)와 같은 JSON-RPC 꼴로 답한다.
    상태(403)와 `WWW-Authenticate` 는 authkit `deny()` 것 그대로다(클라이언트의 재인가 근거)."""
    answer = JsonResponse(
        kit_error(
            _request_id(request),
            FORBIDDEN,
            f"insufficient_scope: 이 연결에는 {BASE_SCOPE} 스코프가 필요합니다. 다시 연결해 읽기 권한을 허용해 주세요.",
            {"error": "insufficient_scope", "scope": BASE_SCOPE},
        ),
        status=403,
        json_dumps_params={"ensure_ascii": False},
    )
    answer["WWW-Authenticate"] = denied["WWW-Authenticate"]
    return answer
