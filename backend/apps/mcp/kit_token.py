"""MCP Bearer 검증을 키트 `validate_access_token`으로 하는 경로(`FLOW_MCP_TOKEN=kit`, #428 F03).

authkit 경로(`sandcorp_authkit.django.authenticate`)와 **같은 규칙·같은 응답**이 목표다. 키트가 모르는 flow 쪽 규칙(`scope` 클레임이 문자열,
`amr` 모양, 대표·멤버 계정 규칙)은 키트 확장 검사(`register_check`)로 더하고, 결과는 authkit `AccessToken`으로 바꿔 뷰에 돌려준다 —
뒤 단계(엔진·도구)는 키트 `AccessToken`을 보지 않는다. 거부는 모두 authkit 예외로 바꿔 던져 뷰가 기존 `deny()`로 응답한다.
키트의 `reject()`·보안 기록은 부르지 않는다. 의도된 차이는 키트가 `nbf`와 신뢰 발급자의 `typ` 헤더를 본다는 것 둘이다.
"""

from __future__ import annotations

from types import MappingProxyType

from asgiref.sync import sync_to_async
from django.conf import settings
from django.http import HttpRequest, HttpResponse

from apps.mcp import auth_log
from apps.tenants import authkit
from sandcorp_authkit.django import AuthNotConfigured, MissingToken, bearer_token, deny
from sandcorp_authkit.resource import metadata_url
from sandcorp_authkit.tokens import AccessToken, InsufficientScope, TokenRejected, is_via_social
from sandcorp_kit.auth import tokens as kit_tokens

BASE_SCOPE = "flow.read"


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
        return deny(request, TokenRejected(exc.reason), resource_metadata_url=metadata)
    except (MissingToken, InsufficientScope) as exc:
        if isinstance(exc, InsufficientScope):
            auth_log.log_rejection(request, "scope")
        return deny(request, exc, resource_metadata_url=metadata)
    return token
