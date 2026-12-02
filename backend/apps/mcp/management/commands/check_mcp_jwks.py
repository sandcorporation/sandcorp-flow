from django.core.management.base import BaseCommand, CommandError

from apps.mcp.kit_jwks import JwksProbeError, probe


class Command(BaseCommand):
    help = "키트 관문(FLOW_MCP_TOKEN=kit 이 쓰는 전송)으로 AUTH_JWKS_URL 을 받아 본다 — 전환 전·롤백 판단용. 실패하면 종료 코드 1."

    def handle(self, *args, **options):
        try:
            kids = probe()
        except JwksProbeError as exc:
            raise CommandError(f"JWKS 확인 실패: {exc}") from exc
        self.stdout.write(self.style.SUCCESS(f"OK: 키 {len(kids)}개 — {', '.join(kids)}"))
