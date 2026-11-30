from django.http import HttpRequest, HttpResponse, JsonResponse
from django.conf import settings
from django.urls import path
from django.views.defaults import page_not_found
from django.views.decorators.http import require_GET

from sandcorp_authkit.resource import metadata_path

from apps.mcp.views import mcp_endpoint, oauth_protected_resource_mcp
from config.api import api


@require_GET
def oauth_protected_resource(request: HttpRequest) -> JsonResponse:
    """RFC 9728 보호 리소스 메타데이터(sandcorp-auth 규칙 6절). 인증 없음."""
    from sandcorp_authkit.django import metadata_response

    from apps.tenants.authkit import API_SCOPES

    return metadata_response(settings.AUTH_RESOURCE, settings.AUTH_ISSUER, API_SCOPES)


@require_GET
def embed_policy(request: HttpRequest) -> HttpResponse:
    """nginx ``auth_request``가 위젯 주소(``/chatbot/…``)마다 부르는 내부 정책(#248, ADR-0034). 인증 없음.

    원래 주소는 ``X-Original-URI``(nginx ``$request_uri``)로 받고 frame-ancestors 값을 ``X-Frame-Ancestors``에 실어 204로 답한다.
    nginx는 ``/api/``·``/mcp``·``/.well-known`` 만 앱으로 넘기므로 이 경로는 바깥에서 닿지 않는다(nginx ``internal`` 위치로만).
    """
    from apps.flows.embed_policy import frame_ancestors_for_uri

    response = HttpResponse(status=204)
    response["X-Frame-Ancestors"] = frame_ancestors_for_uri(request.headers.get("X-Original-URI", ""))
    return response


def not_found(request: HttpRequest, exception: Exception) -> HttpResponse:
    """어느 경로에도 맞지 않는 요청(#368). ``/api/`` 아래는 API 404 꼴(``{detail}``)의 JSON 으로, 그 밖은 Django 기본으로 답한다.

    문구는 nginx 정적 404(widget/public/404.html)·admin 404 화면(NotFoundPage)과 같다.
    catch-all 경로가 아니라 handler404 라 ``APPEND_SLASH`` 리다이렉트는 그대로다. DEBUG=True 서버에선 Django 디버그 404 가 대신 뜬다.
    """
    if request.path_info.startswith("/api/"):
        return JsonResponse({"detail": "페이지를 찾을 수 없습니다"}, status=404, json_dumps_params={"ensure_ascii": False})
    return page_not_found(request, exception)


handler404 = not_found

urlpatterns = [
    path("api/", api.urls),
    path("_internal/embed-policy", embed_policy),
    path(".well-known/oauth-protected-resource", oauth_protected_resource),
    # MCP 서버(#74): API와 다른 리소스(aud …/mcp)라 메타데이터도 경로별(RFC 9728 3.1).
    path("mcp", mcp_endpoint),
    path(metadata_path(settings.AUTH_MCP_RESOURCE).removeprefix("/"), oauth_protected_resource_mcp),
]
