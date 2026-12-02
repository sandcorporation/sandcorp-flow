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
    assert "멤버도 쓸 수 있" in tool.description and "flow.admin 스코프" in tool.description


def test_admin_only_tools_still_say_so():
    for name in ("set_deploy_approval", "set_public_flow_view"):
        tool = registry.get_tool(name)
        assert tool is not None and tool.permission is not None and "Admin 전용" in tool.description
