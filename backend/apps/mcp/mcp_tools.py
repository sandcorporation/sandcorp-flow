"""키트 `mcp_tools` 탐색 자리 — 앱 적재 때 flow 도구를 키트 등록부에 올린다(등록부는 적재 뒤 봉인된다)."""

from apps.mcp.kit_bridge import bridge_all

bridge_all()
