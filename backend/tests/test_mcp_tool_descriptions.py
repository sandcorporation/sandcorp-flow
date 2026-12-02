"""MCP 도구 설명 문구가 실제 권한과 같다(#460).

삭제·재빌드·기억 삭제는 화면(HTTP)에서 Member 가 이미 하던 일이라 멤버십 권한 비트가 없다(ADR-0033) —
`flow.admin` 스코프만 필요하다. 설명이 「Admin 전용」이면 모델이 Member 에게 시도조차 안 한다.
"""
from __future__ import annotations

import pytest

import apps.mcp.mcp_tools  # noqa: F401 — 도구 등록
from apps.mcp import registry
from tests.test_mcp_knowledge_writes import ADMIN_TOOLS


@pytest.mark.parametrize("name", ADMIN_TOOLS)
def test_member_usable_tool_does_not_claim_admin_only(name):
    tool = registry.get_tool(name)
    assert tool is not None and tool.permission is None and tool.scope == "flow.admin"  # 실제 권한: 비트 없음, 스코프만

    assert "Admin 전용" not in tool.description
    assert "멤버도 쓸 수 있" in tool.description and "필요 스코프: flow.admin." in tool.description


def test_admin_only_tools_still_say_so():
    for name in ("set_deploy_approval", "set_public_flow_view"):
        tool = registry.get_tool(name)
        assert tool is not None and tool.permission is not None and "Admin 전용" in tool.description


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
