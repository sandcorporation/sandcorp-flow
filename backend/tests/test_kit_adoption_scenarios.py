"""F04(#432) — 단계 A 시나리오 묶음(스펙 #428 §4.1). `FLOW_MCP_TOKEN` 두 값(authkit|kit) 모두에서 같은 결과여야 한다.

기본값이 `kit`으로 바뀌는 곳이라(운영 효과 첫 지점) 사람 시나리오를 처음부터 끝까지 본다: 같은 토큰을 두 검증기가 모두 받고(실토큰 모양),
`aud`·issuer 규칙이 그대로이며, 멤버십·권한 비트·감사는 토큰 검증 방식과 무관하게 같다. 외부 경계(JWKS·시계)만 대역이다.
"""

from __future__ import annotations

import uuid

import jwt
import pytest
from django.http import HttpResponse
from django.test import RequestFactory

import config.settings.base as base_settings
from apps.mcp import registry, views
from apps.mcp.models import McpAuditEvent
from apps.tenants.models import Membership, User
from authkit_fakes import ISSUER, MEMBER_SUB, OWNER, FixedClock, Signer
from kit_fakes import TOKEN_MODES, mode  # noqa: F401 — mode 는 픽스처
from mcp_helpers import (  # noqa: F401 — clock·signer·flow_validator는 픽스처
    API,
    MCP,
    MCP_METADATA,
    call,
    clock,
    flow_validator,
    make_tenant,
    mcp_token,
    member_of,
    owner_token,
    post,
    rpc,
    signer,
    tool_text,
)
from sandcorp_authkit.tokens import AccessToken
from test_mcp_flow_tools import SIMPLE_OPS, err, new_flow, ok

pytestmark = pytest.mark.django_db

OTHER_MEMBER_SUB = "m_01JB2Z3Y4X5W6V7T8S9R0Q1P2P"


def _tool_call(token: str, name: str, arguments: dict[str, object] | None = None):
    return post(rpc("tools/call", {"name": name, "arguments": arguments or {}}), token)


# ── S3b · S3c ─────────────────────────────────────────────────────────────────


def test_s3b_social_session_owner_with_admin_membership_edits_flow(mode: str, signer: Signer) -> None:  # noqa: F811
    """소셜 세션(`amr: ["fed"]`) 소유자 — Operator 기능은 닫혀도 MCP는 멤버십대로 쓴다."""
    tenant = make_tenant("acme")
    member_of(tenant, Membership.ROLE_ADMIN, sub=OWNER)
    token = signer.token(aud=MCP, scope="flow.read flow.write", amr=["fed"])
    flow_id = new_flow(token)

    result = ok(call(token, "update_flow", {"flow_id": flow_id, "ops": SIMPLE_OPS}))

    assert result["valid"] is True  # 거절하지 않는다 — 멤버십(Admin)대로 편집된다


def test_s3c_plain_member_lists_own_memberships(mode: str, signer: Signer) -> None:  # noqa: F811
    """일반 멤버(`acct: member`, `User`만 있고 `Operator` 없음)는 자기 멤버십 목록을 본다."""
    mine = make_tenant("acme")
    member_of(mine, Membership.ROLE_MEMBER)
    theirs = make_tenant("other")
    member_of(theirs, Membership.ROLE_ADMIN, sub=OTHER_MEMBER_SUB)

    listed = ok(call(mcp_token(signer, scope="flow.read"), "list_tenants"))

    assert [t["slug"] for t in listed["tenants"]] == ["acme"]
    assert listed["tenants"][0]["role"] == Membership.ROLE_MEMBER


# ── S4 · S5 · S5b ─────────────────────────────────────────────────────────────


def test_s4_member_without_deploy_scope_gets_403_step_up(mode: str, signer: Signer) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_MEMBER)

    response = _tool_call(mcp_token(signer, scope="flow.read flow.write"), "deploy_version", {"flow_id": str(uuid.uuid4()), "version": 1})

    assert response.status_code == 403
    assert response["WWW-Authenticate"] == 'Bearer error="insufficient_scope", scope="flow.deploy"'
    assert response.json() == {"error": "forbidden"}


def test_s5_member_with_deploy_scope_lacks_the_bit(mode: str, signer: Signer) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_MEMBER)

    body = call(mcp_token(signer, scope="flow.read flow.deploy"), "deploy_version", {"flow_id": str(uuid.uuid4()), "version": 1})

    assert err(body).startswith("admin_required")


def test_s5b_missing_base_scope_is_403_before_any_tool(mode: str, signer: Signer) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)

    response = _tool_call(mcp_token(signer, scope="flow.write"), "create_flow", {"name": "x"})

    assert response.status_code == 403
    assert response["WWW-Authenticate"] == 'Bearer error="insufficient_scope", scope="flow.read"'
    assert not McpAuditEvent.objects.exists()  # 도구 단계까지 가지 않았다


# ── S6 ────────────────────────────────────────────────────────────────────────


def test_s6_admin_update_flow_leaves_one_audit_row(mode: str, signer: Signer) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)
    token = mcp_token(signer, scope="flow.read flow.write")
    flow_id = new_flow(token)
    McpAuditEvent.objects.all().delete()

    ok(call(token, "update_flow", {"flow_id": flow_id, "ops": SIMPLE_OPS}))

    [event] = McpAuditEvent.objects.all()
    assert (event.tool, event.result_code, event.token_sub) == ("update_flow", "ok", MEMBER_SUB)


# ── S9 ────────────────────────────────────────────────────────────────────────


def test_s9_expired_token_is_401_pointing_at_mcp_metadata(mode: str, signer: Signer, clock: FixedClock) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)
    token = mcp_token(signer, scope="flow.read", exp=int(clock.now().timestamp()) + 60)
    clock.advance(60 + 31)

    response = post(rpc("tools/list"), token)

    assert response.status_code == 401
    assert response["WWW-Authenticate"] == MCP_METADATA + ', error="invalid_token"'


# ── S11 · S12 · S13 ───────────────────────────────────────────────────────────


def test_s11_deactivated_admin_has_no_membership_at_once(mode: str, signer: Signer) -> None:  # noqa: F811
    tenant = make_tenant("acme")
    membership = member_of(tenant, Membership.ROLE_ADMIN)
    token = mcp_token(signer, scope="flow.read")
    assert ok(call(token, "list_flows"))  # 되는 상태
    membership.is_active = False
    membership.save(update_fields=["is_active"])

    assert err(call(token, "list_flows")).startswith("no_membership")  # 토큰은 그대로 유효하다


def test_s12_two_memberships_need_a_tenant_and_reject_others(mode: str, signer: Signer) -> None:  # noqa: F811
    member_of(make_tenant("acme"), Membership.ROLE_ADMIN)
    member_of(make_tenant("beta"), Membership.ROLE_MEMBER)
    make_tenant("stranger")  # 멤버십 없음
    token = mcp_token(signer, scope="flow.read")

    assert err(call(token, "list_flows")).startswith("tenant_required")
    assert err(call(token, "list_flows", {"tenant": "stranger"})).startswith("tenant_not_found")
    assert ok(call(token, "list_flows", {"tenant": "beta"}))["flows"] == []


def test_s13_valid_idp_token_without_flow_user_sees_everything_empty(mode: str, signer: Signer) -> None:  # noqa: F811
    """flow `User`가 없는 처음 연결: 200 전 도구 목록 / 빈 `list_tenants` / `no_membership`. 사용자 행은 안 생긴다."""
    make_tenant("acme")
    token = mcp_token(signer, scope="flow.read flow.write")
    assert not User.objects.exists()

    listed = post(rpc("tools/list"), token)
    tenants = ok(call(token, "list_tenants"))
    tenant_tool = call(token, "list_flows")

    assert listed.status_code == 200
    assert [t["name"] for t in listed.json()["result"]["tools"]] == [t.name for t in registry.all_tools()]
    assert tenants == {"tenants": []}
    assert err(tenant_tool).startswith("no_membership")
    assert not User.objects.exists()


# ── 같은 토큰을 두 검증기가 받는다 · aud·issuer 불변 ─────────────────────────────


async def _flow_mcp_token(token: str) -> AccessToken:
    request = RequestFactory().post("/mcp", data="{}", content_type="application/json", headers={"Authorization": f"Bearer {token}"})
    result = await views._authenticate(request)
    assert not isinstance(result, HttpResponse), result.content
    assert request.flow_mcp_token is result  # type: ignore[attr-defined]
    return result


async def test_same_token_accepted_by_both(signer: Signer, clock: FixedClock, settings) -> None:  # noqa: F811
    """sandcorp-auth 실토큰 모양(헤더 `typ: JWT`·EdDSA·`kid`, `scope` 문자열, `acct`/`amr`)을 두 검증기가 같은 결과로 받는다."""
    tokens = {
        "owner": signer.token(aud=MCP, scope="flow.read flow.write flow.deploy flow.admin"),
        "owner_social": signer.token(aud=MCP, scope="flow.read flow.write", amr=["fed"]),
        "member": mcp_token(signer, scope="flow.read flow.write"),
    }
    for raw in tokens.values():
        header = jwt.get_unverified_header(raw)
        assert (header["typ"], header["alg"], header["kid"]) == ("JWT", "EdDSA", signer.jwks.key.kid)

    seen: dict[str, dict[str, AccessToken]] = {name: {} for name in tokens}
    for mode_name in TOKEN_MODES:
        settings.FLOW_MCP_TOKEN = mode_name
        for name, raw in tokens.items():
            seen[name][mode_name] = await _flow_mcp_token(raw)

    for name, by_mode in seen.items():
        assert by_mode["authkit"] == by_mode["kit"], name
    assert seen["owner"]["kit"].acct is None and seen["owner"]["kit"].via_social is False
    assert seen["owner_social"]["kit"].via_social is True
    assert seen["member"]["kit"].acct == "member"


def test_aud_issuer_unchanged(mode: str, signer: Signer, settings) -> None:  # noqa: F811
    """MCP 리소스(`aud`)와 issuer는 그대로다 — 다른 리소스(API) 토큰·다른 issuer 토큰은 두 값 모두 401."""
    assert settings.AUTH_ISSUER == ISSUER == "https://auth.sandcorp.co.kr"
    assert settings.AUTH_MCP_RESOURCE == MCP == "https://flow.sandcorp.co.kr/mcp"
    invalid = MCP_METADATA + ', error="invalid_token"'

    for token in (
        signer.member_token(aud=API, scope="flow.read"),  # API 토큰은 /mcp에서 거부
        mcp_token(signer, iss="https://auth.example.com"),
        signer.member_token(aud=[MCP], scope="flow.read"),  # `aud` 목록은 거부(정확히 같은 문자열만)
        signer.member_token(aud=MCP + "/", scope="flow.read"),
    ):
        response = post(rpc("tools/list"), token)
        assert response.status_code == 401
        assert response["WWW-Authenticate"] == invalid

    assert post(rpc("tools/list"), mcp_token(signer, scope="flow.read")).status_code == 200


def test_default_token_validator_is_kit() -> None:
    """F04 — 기본값이 `kit`이다(운영 효과 첫 지점). 롤백은 환경변수 `FLOW_MCP_TOKEN=authkit` 재배포."""
    assert base_settings.FLOW_MCP_TOKEN == "kit"
    assert base_settings.FLOW_MCP_ENGINE == "legacy"  # 엔진은 단계 B
