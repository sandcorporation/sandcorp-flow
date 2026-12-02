"""`/mcp` 전송(Streamable HTTP의 JSON 응답 모드, 세션 없음)과 `/.well-known/oauth-protected-resource/mcp`.

POST 한 메시지 → JSON 한 답. 알림은 202, GET 등은 405, 배치는 400, 본문 상한 초과는 413. 허용 목록(`FLOW_MCP_ALLOWED_ORIGINS`)에 없는
`Origin`은 인증 전에 403 `origin_forbidden`(`Origin`이 없으면 통과).
인증은 sandcorp-authkit(어댑터 `authkit.mcp_bearer_config`, aud=`AUTH_MCP_RESOURCE`)로 `flow.read`가 기본이고, 도구마다 더 필요한
스코프는 `tools/call`에서 본다(모자라면 403 `insufficient_scope`).
"""

from __future__ import annotations

import json
import logging

from asgiref.sync import sync_to_async
from django.conf import settings
from django.core.exceptions import ImproperlyConfigured
from django.http import HttpRequest, HttpResponse, JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET

from apps.mcp import auth_log
from apps.mcp.kit_token import authenticate_kit
from apps.mcp.protocol import (
    INVALID_REQUEST,
    PARSE_ERROR,
    SUPPORTED_PROTOCOL_VERSIONS,
    dispatch,
    error_response,
    is_notification,
)
from apps.mcp.registry import MCP_SCOPES
from apps.tenants import authkit
from sandcorp_authkit.django import (
    AuthNotConfigured,
    MissingToken,
    authenticate,
    deny,
    metadata_response,
)
from sandcorp_authkit.tokens import AccessToken, InsufficientScope, TokenRejected
from sandcorp_kit.core.errors import error_response as kit_error_response
from sandcorp_kit.mcp import conf as kit_mcp_conf
from sandcorp_kit.mcp import http as kit_http

logger = logging.getLogger(__name__)

MAX_BODY_BYTES = 1024 * 1024
BASE_SCOPE = "flow.read"


def _rpc_error(status: int, code: int, message: str) -> JsonResponse:
    return JsonResponse(error_response(None, code, message), status=status)


async def _authenticate_authkit(request: HttpRequest) -> AccessToken | HttpResponse:
    config = authkit.mcp_bearer_config()
    try:
        # JWKS 조회가 동기 HTTP라 스레드에서 돈다.
        return await sync_to_async(authenticate)(request, BASE_SCOPE, config)
    except (AuthNotConfigured, MissingToken, TokenRejected, InsufficientScope) as exc:
        if isinstance(exc, TokenRejected):
            auth_log.log_rejection(request, auth_log.authkit_reason(str(exc)))
        elif isinstance(exc, InsufficientScope):
            auth_log.log_rejection(request, "scope")
        return deny(request, exc, resource_metadata_url=config.resource_metadata_url)


async def _authenticate(request: HttpRequest) -> AccessToken | HttpResponse:
    """Bearer 검증은 여기서 한 번만(`FLOW_MCP_TOKEN`: authkit | kit). 성공하면 어느 경로든 같은 곳에 결과를 둔다:
    `request.flow_mcp_token`(authkit `AccessToken`) — 뒤 단계가 읽는 유일한 인증 결과다."""
    switch = settings.FLOW_MCP_TOKEN
    if switch not in _TOKEN_VALIDATORS:
        raise ImproperlyConfigured(f"FLOW_MCP_TOKEN={switch!r} — authkit | kit")
    result = await _TOKEN_VALIDATORS[switch](request)
    if isinstance(result, AccessToken):
        request.flow_mcp_token = result  # type: ignore[attr-defined]
    return result


_TOKEN_VALIDATORS = {"authkit": _authenticate_authkit, "kit": authenticate_kit}
_ENGINES = ("legacy", "kit")


@csrf_exempt
async def mcp_endpoint(request: HttpRequest) -> HttpResponse:
    if request.method != "POST":
        response = HttpResponse(status=405)
        response["Allow"] = "POST"
        return response

    # 브라우저 출처 검사(D1) — 인증보다 앞이고 토큰·엔진 스위치와 무관하게 늘 켜 있다. `Origin`이 없는 요청(서버 커넥터)은 통과.
    origin = request.headers.get("Origin")
    if origin is not None and origin not in kit_mcp_conf.allowed_origins():
        return kit_error_response("origin_forbidden", "허용되지 않은 Origin", 403)

    engine = settings.FLOW_MCP_ENGINE
    if engine not in _ENGINES:  # 오타가 조용히 legacy로 내려가지 않게(토큰 스위치와 같다)
        raise ImproperlyConfigured(f"FLOW_MCP_ENGINE={engine!r} — legacy | kit")
    token = await _authenticate(request)
    if isinstance(token, HttpResponse):
        return token

    if engine == "kit":  # 프로토콜·인자·스코프 문지기는 키트 — 인증 결과는 request.flow_mcp_token 으로 건넨다
        return await kit_http.async_endpoint(request)

    version = request.headers.get("MCP-Protocol-Version")
    if version is not None and version not in SUPPORTED_PROTOCOL_VERSIONS:
        return _rpc_error(400, INVALID_REQUEST, f"unsupported MCP-Protocol-Version: {version}")

    declared = request.headers.get("Content-Length", "")
    if declared.isdigit() and int(declared) > MAX_BODY_BYTES or len(request.body) > MAX_BODY_BYTES:
        return _rpc_error(413, INVALID_REQUEST, f"request body over {MAX_BODY_BYTES} bytes")

    try:
        message = json.loads(request.body)
    except (ValueError, UnicodeDecodeError):
        return _rpc_error(400, PARSE_ERROR, "parse error")
    if isinstance(message, list):
        return _rpc_error(400, INVALID_REQUEST, "batches are not supported")
    if not isinstance(message, dict):
        return _rpc_error(400, INVALID_REQUEST, "request must be a JSON object")
    if is_notification(message):
        return HttpResponse(status=202)

    try:
        answer = await dispatch(message, token=token, issuer=settings.AUTH_ISSUER)
    except InsufficientScope as exc:
        return deny(request, exc, resource_metadata_url=authkit.mcp_bearer_config().resource_metadata_url)
    return JsonResponse(answer)


@require_GET
def oauth_protected_resource_mcp(request: HttpRequest) -> JsonResponse:
    """RFC 9728 경로별 메타데이터 — MCP 리소스. 인증 없음."""
    return metadata_response(settings.AUTH_MCP_RESOURCE, settings.AUTH_ISSUER, MCP_SCOPES)
