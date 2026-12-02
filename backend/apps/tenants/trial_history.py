"""무료 AI 대화를 받은 계정의 탈퇴 이력(#600) — 같은 이메일로 다시 가입해도 무료 몫을 또 주지 않는다.

- `remember_withdrawal(user)`   : 탈퇴하는 사용자가 무료 몫을 받은 적이 있고 검증된 이메일이 있으면 그 이메일의 해시를 남긴다.
- `already_received(user)`      : 이 사용자의 검증된 이메일이 보관 기간 안의 탈퇴 이력에 있는가.
- `prune_trial_withdrawals()`   : 보관 기간(1년)이 지난 이력을 지운다(주기 작업).

개인정보는 해시뿐이다(HMAC-SHA256, 키는 서버 비밀). 원문 이메일은 어디에도 남기지 않는다. 검증되지 않은 이메일은 남의 것일 수 있어 쓰지 않는다.
"""
from __future__ import annotations

import hashlib
import hmac
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.utils import timezone

from apps.tenants.models import TrialWithdrawal, User

RETENTION = timedelta(days=365)


def _hash(email: str) -> str:
    return hmac.new(settings.SECRET_KEY.encode(), email.strip().lower().encode(), hashlib.sha256).hexdigest()


def _verified_email(user: User) -> str | None:
    email = (user.email or "").strip()
    return email if email and user.email_verified is True else None


def remember_withdrawal(user: User) -> bool:
    """남겼으면 True. 이미 같은 해시가 있으면 보관 기간을 다시 센다."""
    email = _verified_email(user)
    if user.trial_granted_at is None or email is None:
        return False
    with transaction.atomic():
        TrialWithdrawal.objects.update_or_create(email_hash=_hash(email), defaults={"created_at": timezone.now()})
    return True


def already_received(user: User) -> bool:
    email = _verified_email(user)
    if email is None:
        return False
    return TrialWithdrawal.objects.filter(
        email_hash=_hash(email), created_at__gte=timezone.now() - RETENTION
    ).exists()


def prune_trial_withdrawals() -> int:
    deleted, _ = TrialWithdrawal.objects.filter(created_at__lt=timezone.now() - RETENTION).delete()
    return deleted
