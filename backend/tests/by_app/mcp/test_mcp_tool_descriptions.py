"""MCP 도구 설명 문구가 실제 권한과 같다(#460).

삭제·재빌드·기억 삭제는 화면(HTTP)에서 Member 가 이미 하던 일이라 멤버십 권한 비트가 없다(ADR-0033) —
`flow.admin` 스코프만 필요하다. 설명이 「Admin 전용」이면 모델이 Member 에게 시도조차 안 한다.
"""
from __future__ import annotations

import pytest

import apps.mcp.mcp_tools  # noqa: F401 — 도구 등록
from apps.mcp import registry
from tests.by_app.mcp.test_mcp_knowledge_writes import ADMIN_TOOLS


@pytest.mark.parametrize("name", ADMIN_TOOLS)
def test_member_usable_tool_does_not_claim_admin_only(name):
    tool = registry.get_tool(name)
    assert tool is not None and tool.permission is None and tool.scope == "flow.admin"  # 실제 권한: 비트 없음, 스코프만

    assert "Admin 전용" not in tool.description
    assert "멤버도 쓸 수 있" in tool.description and "필요 스코프: flow.admin." in tool.description


def test_admin_only_tools_still_say_so():
    for name in ("set_deploy_approval", "set_public_flow_view"):
        tool = registry.get_tool(name)
        assert tool is not None and tool.permission is not None and "필요 역할: 관리자." in tool.description


def test_every_tool_description_names_its_required_scope():
    """tools/list 가 스코프로 거르지 않으니(MCP 명세) 설명이 필요 스코프를 알린다 — 레지스트리가 자동으로 붙인다(#491)."""
    tools = registry.all_tools()
    assert tools
    for tool in tools:
        assert f"필요 스코프: {tool.scope}." in tool.description, tool.name
        assert tool.description.count("필요 스코프") == 1, tool.name  # 손으로 쓴 설명과 겹치지 않는다
        if tool.confirm:  # 2단계 안내는 스코프 뒤, 설명의 맨 끝
            assert tool.description.endswith(registry.DESCRIPTION_SUFFIX), tool.name
        # 손으로 쓴 설명에 스코프 이름이 또 있으면 중복이다
        assert tool.description.count(tool.scope) == 1, tool.name


def test_deploy_version_description_names_flow_deploy():
    tool = registry.get_tool("deploy_version")
    assert tool is not None and "필요 스코프: flow.deploy." in tool.description


def test_admin_only_tools_name_the_required_role_exactly_once():
    """멤버에게 거부될 도구(권한 비트가 ADMIN_ONLY)만 「필요 역할: 관리자.」를 알리고, 손으로 쓴 「Admin 전용」은 겹치지 않는다(#531)."""
    from apps.tenants.permissions import ADMIN_ONLY

    gated = [t for t in registry.all_tools() if t.permission in ADMIN_ONLY]
    assert len(gated) >= 15
    for tool in gated:
        assert tool.description.count("필요 역할: 관리자.") == 1, tool.name
        assert tool.description.index("필요 역할") > tool.description.index("필요 스코프"), tool.name
        if tool.confirm:
            assert tool.description.endswith(registry.DESCRIPTION_SUFFIX), tool.name
    for tool in registry.all_tools():
        if tool.permission not in ADMIN_ONLY:
            assert "필요 역할" not in tool.description, tool.name


def test_tool_descriptions_use_the_words_the_screen_uses():
    """모델이 사용자에게 옮겨 말하는 글이라 화면에서 쓰는 낱말을 쓴다 — 테넌트·노드·턴·임베드·웹훅·임베딩·인제스션·Admin·Member·Provider·권한 비트는 쓰지 않는다(#531, #594)."""
    import re

    old = re.compile(r"(?<![가-힣])(테넌트|노드|턴|임베드|웹훅|임베딩)|Admin|Member|Provider|인제스션|권한 비트")
    for tool in registry.all_tools():
        found = old.search(tool.description)
        assert found is None, f"{tool.name}: {found.group(0)}"
        for field, spec in tool.args_model.model_fields.items():
            found = old.search(spec.description or "")
            assert found is None, f"{tool.name}.{field}: {found.group(0)}"


def test_create_flow_description_says_the_draft_has_a_start_step():
    tool = registry.get_tool("create_flow")
    assert tool is not None and "시작 단계" in tool.description and "빈 초안" not in tool.description


@pytest.mark.django_db
def test_member_rejection_names_the_role_in_screen_words(tenant_with_key):
    from apps.mcp.access import require_tool_permission
    from apps.mcp.registry import ToolError
    from apps.tenants.permissions import FLOW_DEPLOY
    from tests.utils import make_membership

    tenant, _ = tenant_with_key
    member = make_membership(tenant, "member")
    with pytest.raises(ToolError) as caught:
        require_tool_permission(member, FLOW_DEPLOY)

    assert caught.value.code == "admin_required"
    assert caught.value.message == "관리자만 쓸 수 있는 도구입니다. 내 역할: 팀원"  # 내부 권한 이름(flow.*)은 로그에만(#566)
