"""MCP 시험 도우미(#75에서 옮김) — 토큰·호출·테넌트/멤버십·시험용 쓰기 도구.

픽스처(`clock`·`signer`·autouse `flow_validator`·`write_tool`)는 쓰는 시험 모듈에서 import해 둔다.
외부 경계(JWKS·시계)만 sandcorp-authkit 대역(`authkit_fakes`)으로 바꾸고, 검증기·DB·뷰는 실제 객체다.
"""

from __future__ import annotations

import json
import secrets
from collections.abc import Iterator
from contextlib import contextmanager

import pytest
from django.test import Client
from pydantic import BaseModel

from apps.mcp import registry
from apps.mcp.access import TenantArgs
from apps.mcp.registry import JSONObject, ToolContext
from apps.tenants.models import Membership, Tenant, User
from apps.tenants.permissions import FLOW_EDIT
from authkit_fakes import ISSUER, MEMBER_SUB, OWNER, FakeJwks, FixedClock, Signer, use_fake_jwks
from kit_fakes import kit_jwks

MCP = "https://flow.sandcorp.co.kr/mcp"
API = "https://flow.sandcorp.co.kr/api"
MCP_METADATA = 'Bearer resource_metadata="https://flow.sandcorp.co.kr/.well-known/oauth-protected-resource/mcp"'


@pytest.fixture
def clock() -> FixedClock:
    return FixedClock()


@pytest.fixture
def signer(clock: FixedClock) -> Signer:
    return Signer(FakeJwks(), clock)


@pytest.fixture(autouse=True)
def flow_validator(monkeypatch: pytest.MonkeyPatch, signer: Signer, clock: FixedClock) -> Iterator[None]:
    """MCP 토큰 검증기가 보는 외부 경계 — 같은 키·같은 시계의 JWKS 대역(authkit 쪽은 운영자 API 등이 쓴다)."""
    use_fake_jwks(monkeypatch, signer.jwks, clock)
    with kit_jwks(signer.jwks, clock):
        yield


def mcp_token(signer: Signer, *, sub: str = MEMBER_SUB, scope: str = "flow.read flow.write", **extra: object) -> str:
    return signer.member_token(sub=sub, aud=MCP, scope=scope, **extra)


def owner_token(signer: Signer, scope: str = "flow.read flow.write") -> str:
    return signer.token(aud=MCP, scope=scope)


def post(body: object, token: str | None = None, *, raw: bytes | None = None, headers: dict[str, str] | None = None):
    client = Client()
    if token is not None:
        client.defaults["HTTP_AUTHORIZATION"] = f"Bearer {token}"
    data = raw if raw is not None else json.dumps(body)
    return client.post("/mcp", data=data, content_type="application/json", headers=headers)


def rpc(method: str, params: dict[str, object] | None = None, *, id: int = 1) -> dict[str, object]:
    message: dict[str, object] = {"jsonrpc": "2.0", "id": id, "method": method}
    if params is not None:
        message["params"] = params
    return message


def call(token: str, tool: str, arguments: dict[str, object] | None = None) -> dict:
    response = post(rpc("tools/call", {"name": tool, "arguments": arguments or {}}), token)
    assert response.status_code == 200, response.content
    return response.json()


def tool_text(body: dict) -> str:
    return body["result"]["content"][0]["text"]


def error_code(body: dict) -> str:
    """도구 오류의 코드 — 사람이 읽는 글(content)이 아니라 `structuredContent.error` 에서 읽는다(#594)."""
    result = body["result"]
    assert result["isError"] is True, tool_text(body)
    return result["structuredContent"]["error"]


def make_tenant(slug: str | None, *, active: bool = True) -> Tenant:
    tenant = Tenant.objects.create_with_key(name=f"{slug or 'noslug'} corp", raw_key=secrets.token_urlsafe(16))
    tenant.slug = slug
    tenant.is_active = active
    tenant.save(update_fields=["slug", "is_active"])
    return tenant


def member_of(tenant: Tenant, role: str = Membership.ROLE_MEMBER, *, sub: str = MEMBER_SUB, active: bool = True) -> Membership:
    user, _ = User.objects.get_or_create(
        iss=ISSUER, sub=sub, defaults={"acct": User.Acct.OWNER if sub == OWNER else User.Acct.MEMBER}
    )
    return Membership.objects.create(user=user, tenant=tenant, role=role, is_active=active)


# ── 시험용 도구(등록부 두 곳: flow 등록부와, 키트 엔진용 키트 등록부) ─────────────────────


def enable_kit_testing(settings) -> None:
    """키트 등록부는 앱 적재 뒤 봉인된다 — 시험이 도구를 더하려면 `SANDCORP_KIT["TESTING"]`을 켜고 `TOOLS.override`를 쓴다."""
    settings.SANDCORP_KIT = {**settings.SANDCORP_KIT, "TESTING": True}


@pytest.fixture
def kit_testing(settings) -> None:
    enable_kit_testing(settings)


def invalid_fields(body: dict) -> dict:
    """키트 엔진의 인자 검증 거부(D4·D5) — JSON-RPC `-32602`·`invalid_args`이고, 어느 칸이 틀렸는지를 `fields`로 돌려준다."""
    assert body["error"]["code"] == -32602, body
    assert body["error"]["data"]["error"] == "invalid_args", body
    return body["error"]["data"]["fields"]


def step_up_header(scope: str) -> str:
    """스코프 부족 403의 `WWW-Authenticate` — 키트 엔진은 리소스 메타데이터 주소를 함께 건넨다."""
    from django.conf import settings
    from sandcorp_authkit.resource import metadata_url

    return f'Bearer error="insufficient_scope", scope="{scope}", resource_metadata="{metadata_url(settings.AUTH_MCP_RESOURCE)}"'


@contextmanager
def temp_tool(name: str, description: str, args_model, handler, **options) -> Iterator[None]:
    """flow 등록부에 시험 도구를 등록하고, 같은 도구를 키트 등록부에도 다리로 얹는다(엔진 스위치와 무관하게 쓸 수 있게)."""
    from apps.mcp.kit_bridge import bridge
    from sandcorp_kit.mcp.registry import TOOLS

    registry.register(name, description, args_model, **options)(handler)
    tool = registry.get_tool(name)
    assert tool is not None
    try:
        with TOOLS.override({name: bridge(tool)}):
            yield
    finally:
        registry.unregister(name)


class _EchoArgs(TenantArgs):
    text: str = ""


ECHO_CALLS: list[str] = []  # 시험용 쓰기 도구 처리기가 실제로 돈 횟수(거부된 호출에서 안 도는지 본다)


@pytest.fixture
def write_tool(settings) -> Iterator[str]:
    enable_kit_testing(settings)
    ECHO_CALLS.clear()

    async def echo(ctx: ToolContext, args: _EchoArgs) -> JSONObject:
        ECHO_CALLS.append(args.text)
        assert ctx.membership is not None
        return {"tenant": ctx.membership.tenant.slug, "text": args.text}

    name = "test_echo_write"
    with temp_tool(name, "시험용 쓰기 도구.", _EchoArgs, echo, scope="flow.write", permission=FLOW_EDIT, writes=True):
        yield name


class _NoArgs(BaseModel):
    pass


@pytest.fixture
def boom_tool(settings) -> Iterator[str]:
    """처리기가 예상 못 한 예외를 던지는 읽기 도구(D15)."""
    enable_kit_testing(settings)

    async def boom(ctx: ToolContext, args: _NoArgs) -> JSONObject:
        raise RuntimeError("secret-internal-detail")

    with temp_tool("test_boom_read", "시험용: 처리기 예외.", _NoArgs, boom, scope="flow.read", permission=None):
        yield "test_boom_read"


@pytest.fixture
def admin_read_tool(settings) -> Iterator[str]:
    """`flow.admin` 스코프가 필요한 읽기 도구 — 읽기 도구의 스코프 거부(D10·D14)를 보려는 시험용."""
    enable_kit_testing(settings)

    async def peek(ctx: ToolContext, args: _NoArgs) -> JSONObject:
        return {"ran": True}

    with temp_tool("test_admin_read", "시험용: flow.admin 읽기.", _NoArgs, peek, scope="flow.admin", permission=None, idempotent=True):
        yield "test_admin_read"
