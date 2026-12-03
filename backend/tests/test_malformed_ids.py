"""모양이 틀린 id 가 500 이 되지 않는다(#459) — 경로 인자·위젯 session_id.

OpenAPI 의 모든 ``{…id}`` 경로를 이 쪽 인증으로 한 번씩 부르는 쓸기 시험이라, 새 경로가 같은 꼴로 500 을 내면 잡는다.
"""
from __future__ import annotations

import json

import pytest
from django.test import Client

from tests.utils import make_membership, member_token

SKIP = ("stream", "events", "sse")  # 열린 채 이어지는 응답은 이 시험 대상이 아니다


def _id_routes() -> list[tuple[str, str]]:
    from config.api import api

    routes = []
    for path, item in api.get_openapi_schema()["paths"].items():
        if any(word in path for word in SKIP):
            continue
        params = [p for p in item.get("parameters", []) if p["in"] == "path"]
        for method, op in item.items():
            if method not in ("get", "post", "put", "patch", "delete"):
                continue
            names = {p["name"] for p in params} | {p["name"] for p in op.get("parameters", []) if p["in"] == "path"}
            if any(n == "id" or n.endswith("_id") for n in names):
                routes.append((method, path))
    return sorted(routes)


ROUTES = _id_routes()


def test_unhandled_django_validation_error_becomes_404_or_400():
    """어떤 경로가 모델 조회에서 ValidationError 를 올려도 500 이 아니다 — 전역 처리기가 받는다."""
    from django.core.exceptions import ValidationError
    from django.test import RequestFactory

    from config.api import _django_validation_error

    request = RequestFactory().get("/api/x")
    bad_value = ValidationError("“x” is not a valid UUID.", code="invalid")
    other = ValidationError("값이 너무 깁니다.", code="max_length")

    assert _django_validation_error(request, bad_value).status_code == 404
    response = _django_validation_error(request, other)
    assert response.status_code == 400 and json.loads(response.content) == {"detail": "값이 너무 깁니다."}


def test_the_sweep_covers_real_routes():
    assert len(ROUTES) > 20


@pytest.mark.parametrize("method,path", ROUTES, ids=[f"{m} {p}" for m, p in ROUTES])
@pytest.mark.django_db
def test_malformed_path_id_is_never_a_500(tenant_with_key, operator_token, method, path):
    import re

    tenant, _ = tenant_with_key
    token = operator_token if path.startswith("/operator") else member_token(make_membership(tenant, "admin", name="관리자"))
    url = "/api" + re.sub(r"\{[^}]*\}", "not-a-uuid", path)

    response = Client(raise_request_exception=False).generic(
        method.upper(), url, data=json.dumps({}), content_type="application/json", HTTP_AUTHORIZATION=f"Bearer {token}",
    )

    assert response.status_code < 500, (url, response.status_code, response.content[:200])


@pytest.mark.parametrize("session_id", ["", "not-a-uuid", "12345"])
@pytest.mark.django_db(transaction=True)
async def test_widget_message_with_malformed_session_id_is_404(session_id):
    from django.test import AsyncClient

    resp = await AsyncClient(raise_request_exception=False).post(
        "/api/chat/message", data={"session_id": session_id, "content": "안녕"}, content_type="application/json",
    )

    assert resp.status_code == 404
    assert resp.json() == {"detail": "상담 세션을 찾을 수 없습니다. 새로고침한 뒤 다시 시도해 주세요.", "code": "session_not_found"}
