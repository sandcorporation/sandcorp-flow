from django.conf import settings
from django.core.management.base import BaseCommand, CommandError

from apps.tenants.secret_rotation import rotate_all


class Command(BaseCommand):
    help = (
        "테넌트 비밀(공급자 API 키·TenantSecret)을 TENANT_SECRET_KEYS 의 첫 키로 다시 암호화한다(#439). "
        "되돌리기 어렵다 — 먼저 DB 덤프를 받고 --dry-run 으로 `복호화 실패 0건`을 확인한 뒤에만 실행한다."
    )

    def add_arguments(self, parser):
        parser.add_argument("--dry-run", action="store_true", help="세기만 하고 아무것도 쓰지 않는다.")

    def handle(self, *args, **options):
        if not getattr(settings, "TENANT_SECRET_KEYS", None):
            raise CommandError("TENANT_SECRET_KEYS 가 비어 있다 — 새 키를 앞에 두고 옛 키를 남긴 채 다시 돌린다.")
        dry_run = options["dry_run"]
        report = rotate_all(dry_run=dry_run)
        mode = "dry-run: " if dry_run else ""
        self.stdout.write(
            f"{mode}점검 {report.scanned}건 · 이미 새 키 {report.current}건 · 다시 암호화 {report.to_rotate if dry_run else report.rotated}건"
            f" · 중간에 바뀌어 건너뜀 {report.skipped_changed}건 · 복호화 실패 {len(report.failed)}건"
        )
        if report.failed:
            for label in report.failed:
                self.stderr.write(f"복호화 실패: {label}")
            raise CommandError(f"복호화 실패 {len(report.failed)}건 — 아무것도 쓰지 않았다. 옛 키가 목록에 남아 있는지 확인한다.")
        if report.skipped_changed:
            self.stdout.write("건너뛴 행이 있다 — 한 번 더 돌린다.")
