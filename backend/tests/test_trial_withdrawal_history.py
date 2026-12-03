"""탈퇴한 계정의 무료 AI 대화 지급 이력(#600) — 같은 이메일로 다시 가입하면 무료 몫이 없다. 실제 DB·실제 탈퇴·온보딩 코드."""
from __future__ import annotations

from datetime import timedelta

import pytest
from django.conf import settings
from django.utils import timezone

from apps.tenants import onboarding, trial_history
from apps.tenants.members import forget_user, member_user
from apps.tenants.models import Tenant, TrialWithdrawal, User

ISS = "https://auth.sandcorp.co.kr"


def _signup(sub: str, email: str | None = "same@example.com", *, verified: bool = True) -> User:
    user = member_user(ISS, sub)
    User.objects.filter(pk=user.pk).update(email=email, email_verified=verified)
    user.refresh_from_db()
    return user


def _first_org_turns(user: User, slug: str) -> int:
    membership = onboarding.create_tenant_for(user, slug, slug)
    return Tenant.objects.get(pk=membership.tenant_id).trial_turns_remaining


@pytest.mark.django_db
def test_rejoining_with_the_same_email_after_withdrawal_gets_no_free_turns():
    old = _signup("m_OLD")
    assert _first_org_turns(old, "before-shop") == settings.TRIAL_TURNS
    assert forget_user(ISS, "m_OLD") is True

    returned = _signup("m_NEW")  # 인증 쪽이 새 sub 를 줬다
    membership = onboarding.create_tenant_for(returned, "after-shop", "after-shop")

    tenant = Tenant.objects.get(pk=membership.tenant_id)
    assert tenant.trial_turns_remaining == 0 and tenant.trial_not_granted is True


@pytest.mark.django_db
def test_the_email_matches_regardless_of_case_and_spaces():
    _first_org_turns(_signup("m_CASE_OLD", "Same@Example.com"), "case-shop")
    forget_user(ISS, "m_CASE_OLD")

    returned = _signup("m_CASE_NEW", " same@example.com ")

    assert _first_org_turns(returned, "case-after") == 0


@pytest.mark.django_db
def test_someone_who_never_received_free_turns_can_receive_them_after_rejoining():
    _signup("m_NEVER")  # 조직을 만든 적이 없다 — 받은 것이 없다
    forget_user(ISS, "m_NEVER")
    assert not TrialWithdrawal.objects.exists()

    assert _first_org_turns(_signup("m_AGAIN"), "again-shop") == settings.TRIAL_TURNS


@pytest.mark.django_db
def test_a_different_email_is_not_affected():
    _first_org_turns(_signup("m_A", "a@example.com"), "a-shop")
    forget_user(ISS, "m_A")

    assert _first_org_turns(_signup("m_B", "b@example.com"), "b-shop") == settings.TRIAL_TURNS


@pytest.mark.django_db
def test_an_unverified_email_is_neither_recorded_nor_used_to_refuse():
    _first_org_turns(_signup("m_U1", "u@example.com", verified=False), "u1-shop")
    forget_user(ISS, "m_U1")
    assert not TrialWithdrawal.objects.exists()

    _first_org_turns(_signup("m_V1", "v@example.com"), "v1-shop")
    forget_user(ISS, "m_V1")
    unverified_namesake = _signup("m_V2", "v@example.com", verified=False)  # 남의 이메일을 적었을 수 있다
    assert _first_org_turns(unverified_namesake, "v2-shop") == settings.TRIAL_TURNS


@pytest.mark.django_db
def test_only_a_hash_is_kept_never_the_address():
    _first_org_turns(_signup("m_H", "secret.person@example.com"), "h-shop")
    forget_user(ISS, "m_H")

    [row] = TrialWithdrawal.objects.all()
    assert len(row.email_hash) == 64 and "secret" not in row.email_hash
    assert not User.objects.filter(email="secret.person@example.com").exists()


@pytest.mark.django_db
def test_history_older_than_a_year_no_longer_refuses_and_is_pruned():
    _first_org_turns(_signup("m_Y1", "year@example.com"), "y1-shop")
    forget_user(ISS, "m_Y1")
    TrialWithdrawal.objects.update(created_at=timezone.now() - trial_history.RETENTION - timedelta(days=1))

    assert _first_org_turns(_signup("m_Y2", "year@example.com"), "y2-shop") == settings.TRIAL_TURNS
    assert trial_history.prune_trial_withdrawals() == 1 and not TrialWithdrawal.objects.exists()


@pytest.mark.django_db
def test_prune_keeps_history_within_a_year():
    from django.core.management import call_command

    TrialWithdrawal.objects.create(email_hash="a" * 64)
    old = TrialWithdrawal.objects.create(email_hash="b" * 64)
    TrialWithdrawal.objects.filter(pk=old.pk).update(created_at=timezone.now() - timedelta(days=366))

    call_command("prune_trial_withdrawals")

    assert list(TrialWithdrawal.objects.values_list("email_hash", flat=True)) == ["a" * 64]


@pytest.mark.django_db
def test_withdrawing_twice_keeps_one_row_and_restarts_the_clock():
    first = _signup("m_T1", "twice@example.com")
    _first_org_turns(first, "t1-shop")
    forget_user(ISS, "m_T1")
    TrialWithdrawal.objects.update(created_at=timezone.now() - timedelta(days=300))

    second = _signup("m_T2", "twice@example.com")
    User.objects.filter(pk=second.pk).update(trial_granted_at=timezone.now())  # 어떤 길로든 받은 적이 있는 계정
    forget_user(ISS, "m_T2")

    [row] = TrialWithdrawal.objects.all()
    assert timezone.now() - row.created_at < timedelta(days=1)


# ── 전용 해시 키와 교체, 별칭(#630) ─────────────────────────────────────────


def _withdraw_after_free_turns(sub: str, email: str) -> None:
    _first_org_turns(_signup(sub, email), f"shop-{sub}".lower().replace("_", "-"))
    forget_user(ISS, sub)


@pytest.mark.django_db
def test_history_written_with_the_dedicated_key_survives_a_server_secret_change(settings):
    settings.TRIAL_HISTORY_KEYS = ["history-key-1"]
    _withdraw_after_free_turns("m_K1", "key@example.com")

    settings.SECRET_KEY = "another-server-secret"

    assert trial_history.already_received(_signup("m_K2", "key@example.com"))


@pytest.mark.django_db
def test_history_written_before_the_dedicated_key_is_still_found(settings):
    settings.TRIAL_HISTORY_KEYS = []
    _withdraw_after_free_turns("m_L1", "legacy@example.com")

    settings.TRIAL_HISTORY_KEYS = ["history-key-1"]

    assert _first_org_turns(_signup("m_L2", "legacy@example.com"), "legacy-after") == 0


@pytest.mark.django_db
def test_rotation_looks_up_old_keys_within_the_year_only(settings):
    settings.TRIAL_HISTORY_KEYS = ["history-key-1"]
    _withdraw_after_free_turns("m_R1", "rotate@example.com")
    settings.TRIAL_HISTORY_KEYS = ["history-key-2", "history-key-1"]  # 새 키가 앞(쓰기), 옛 키는 남긴다
    returned = _signup("m_R2", "rotate@example.com")

    assert trial_history.already_received(returned)
    TrialWithdrawal.objects.update(created_at=timezone.now() - trial_history.RETENTION + timedelta(days=1))
    assert trial_history.already_received(returned)
    TrialWithdrawal.objects.update(created_at=timezone.now() - trial_history.RETENTION - timedelta(days=1))
    assert not trial_history.already_received(returned)


@pytest.mark.django_db
def test_withdrawing_again_after_rotation_moves_the_record_to_the_new_key(settings):
    settings.TRIAL_HISTORY_KEYS = ["history-key-1"]
    _withdraw_after_free_turns("m_M1", "move@example.com")
    settings.TRIAL_HISTORY_KEYS = ["history-key-2", "history-key-1"]
    second = _signup("m_M2", "move@example.com")
    User.objects.filter(pk=second.pk).update(trial_granted_at=timezone.now())
    forget_user(ISS, "m_M2")

    settings.TRIAL_HISTORY_KEYS = ["history-key-2"]  # 한 번 다시 남은 이력은 옛 키를 빼도 찾는다

    assert TrialWithdrawal.objects.count() == 1
    assert trial_history.already_received(_signup("m_M3", "move@example.com"))


@pytest.mark.django_db
@pytest.mark.parametrize(
    "alias", ["first.last+shop@example.com", "firstlast@example.com", "first.last@googlemail.com"]
)
def test_aliases_are_not_guessed_to_be_the_same_mailbox(alias):
    """검증된 이메일 문자열 그대로 본다 — `+`·점·공급자 별칭 도메인을 같은 메일함으로 추측하지 않는다."""
    _withdraw_after_free_turns("m_AL1", "first.last@example.com")

    assert not trial_history.already_received(_signup("m_AL2", alias))
