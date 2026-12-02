from django.core.management.base import BaseCommand

from apps.tenants.trial_history import prune_trial_withdrawals


class Command(BaseCommand):
    help = "보관 기간(1년)이 지난 탈퇴 무료 대화 이력(이메일 해시)을 지운다(#600). 주기 작업으로 호출."

    def handle(self, *args, **options):
        deleted = prune_trial_withdrawals()
        self.stdout.write(self.style.SUCCESS(f"pruned {deleted} trial withdrawal(s)"))
