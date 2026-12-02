from django.apps import AppConfig


class McpConfig(AppConfig):
    name = "apps.mcp"
    label = "mcp"

    def ready(self) -> None:
        # 키트 토큰 검증기(`FLOW_MCP_TOKEN=kit`)가 flow 계정 규칙을 더 건다 — 등록만 하고, 검증은 뷰가 스위치대로 부를 때 돈다.
        from apps.mcp import kit_token

        from apps.mcp import kit_jwks  # noqa: F401 — 시스템 검사 등록

        kit_token.register()
