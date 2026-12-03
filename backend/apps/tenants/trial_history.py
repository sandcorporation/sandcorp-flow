"""무료 AI 대화를 받은 계정의 탈퇴 이력(#600) — 같은 이메일로 다시 가입해도 무료 몫을 또 주지 않는다.

- `remember_withdrawal(user)`   : 탈퇴하는 사용자가 무료 몫을 받은 적이 있고 검증된 이메일이 있으면 그 이메일의 해시를 남긴다.
- `already_received(user)`      : 이 사용자의 검증된 이메일이 보관 기간 안의 탈퇴 이력에 있는가.
- `prune_trial_withdrawals()`   : 보관 기간(1년)이 지난 이력을 지운다(주기 작업).

개인정보는 해시뿐이다(HMAC-SHA256). 원문 이메일은 어디에도 남기지 않는다. 검증되지 않은 이메일은 남의 것일 수 있어 쓰지 않는다.

같은 사람의 기준은 검증된 이메일 문자열이다(앞뒤 공백·대소문자만 무시). `+`·점·공급자 별칭 도메인을 같은 메일함으로 추측하지 않는다(#630).

키는 전용 `TRIAL_HISTORY_KEYS`(첫 키가 쓰기 키, 나머지는 교체 전 옛 키)다. 조회는 모든 키 + 서버 비밀(`SECRET_KEY`, 전용 키 이전의
이력)로 한다. 비어 있으면 서버 비밀로 쓴다. 옛 키는 그 키로 쓴 이력의 보관 기간이 지난 뒤에 뺀다.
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


def _hashes(email: str) -> list[str]:
    """이 이메일의 해시 — 첫 값이 지금 쓰는 키, 나머지는 조회에만 쓰는 옛 키."""
    message = email.strip().lower().encode()
    keys = [*settings.TRIAL_HISTORY_KEYS, settings.SECRET_KEY]
    return [hmac.new(key.encode(), message, hashlib.sha256).hexdigest() for key in keys]


def _verified_email(user: User) -> str | None:
    email = (user.email or "").strip()
    return email if email and user.email_verified is True else None


def remember_withdrawal(user: User) -> bool:
    """남겼으면 True. 이미 이력이 있으면 지금 키의 한 줄로 바꾸고 보관 기간을 다시 센다."""
    email = _verified_email(user)
    if user.trial_granted_at is None or email is None:
        return False
    current, *older = _hashes(email)
    with transaction.atomic():
        TrialWithdrawal.objects.filter(email_hash__in=[h for h in older if h != current]).delete()
        TrialWithdrawal.objects.update_or_create(email_hash=current, defaults={"created_at": timezone.now()})
    return True


def already_received(user: User) -> bool:
    email = _verified_email(user)
    if email is None:
        return False
    return TrialWithdrawal.objects.filter(
        email_hash__in=_hashes(email), created_at__gte=timezone.now() - RETENTION
    ).exists()


def prune_trial_withdrawals() -> int:
    deleted, _ = TrialWithdrawal.objects.filter(created_at__lt=timezone.now() - RETENTION).delete()
    return deleted
