"""MCP 2단계 도구(#209)의 한 걸음 — 미리보기·토큰 발급 또는 검사·소비·실행.

전송·프로토콜·인자·스코프는 키트 엔진(`sandcorp_kit.mcp`)이 맡고, flow 도구는 `kit_bridge`가 키트 등록부에 올린다. 키트 엔진 이전의 flow 자체
엔진(`dispatch`·엔진 스위치)은 지웠다(#438).
"""

from __future__ import annotations

from pydantic import BaseModel

from apps.mcp import confirm
from apps.mcp.registry import JSONObject, Tool, ToolContext


async def run_two_step(tool: Tool, ctx: ToolContext, args: BaseModel, given: object) -> JSONObject:
    """2단계 도구(#209): 토큰이 없으면 미리보기 + 토큰, 있으면 검사 → 소비 → 실행. 권한·스코프 검사는 이미 지났다.
    `given`은 키트 엔진이 건네는 `ToolContext.confirm_token`."""
    assert tool.preview is not None
    membership = ctx.require_membership()
    binding = confirm.binding_for(tool.name, str(membership.tenant_id), ctx.token.sub, args)
    if not isinstance(given, str):
        preview = await tool.preview(ctx, args)
        issued = confirm.issue(binding)
        return {"confirm_required": True, "preview": preview, "confirm_token": issued.token, "expires_in": issued.expires_in}
    await confirm.spend(confirm.verify(given, binding))
    return await tool.handler(ctx, args)
