"""테넌트 비밀 암호화 키 분리·회전(#439, F11).

암호화 키는 `SECRET_KEY` 파생에서 분리돼 `TENANT_SECRET_KEYS`(Fernet 키, 쉼표 목록 — 첫 키가 쓰기 키)로 둔다.
옛 `SECRET_KEY` 파생 키는 읽기 전용 꼬리로 늘 남아 옛 암호문이 그대로 풀린다. 시험은 실제 DB·실제 Fernet을 쓴다.
"""
from __future__ import annotations

import base64
import hashlib
import io

import pytest
from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings
from django.core.management import call_command
from django.core.management.base import CommandError

from apps.tenants import crypto
from apps.tenants.models import Tenant, TenantConfig, TenantSecret

NEW_KEY = Fernet.generate_key().decode()
NEWER_KEY = Fernet.generate_key().decode()


def _legacy() -> Fernet:
    """바뀌기 전 파생식 그대로(`SECRET_KEY` → sha256 → urlsafe base64) — 옛 암호문을 만드는 쪽."""
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(settings.SECRET_KEY.encode()).digest()))


def _old(plaintext: str) -> str:
    return _legacy().encrypt(plaintext.encode()).decode()


def _tenant_with_rows() -> tuple[Tenant, TenantConfig]:
    tenant = Tenant.objects.create_with_key(name="Rotate Co", raw_key="rotate-co-key")
    config = TenantConfig.objects.get(tenant=tenant)
    config.llm_api_key = _old("sk-llm-1")
    config.embed_api_key = _old("sk-embed-1")
    config.ocr_api_key = ""  # 빈 칸은 그대로 둔다
    config.save()
    TenantSecret.objects.create(tenant=tenant, name="ERP_TOKEN", ciphertext=_old("erp-secret-value"))
    return tenant, config


def test_old_ciphertext_still_decrypts(settings) -> None:
    """새 키를 켜도 `SECRET_KEY` 파생으로 쓴 옛 암호문이 풀린다."""
    old = _old("sk-before")
    settings.TENANT_SECRET_KEYS = [NEW_KEY]

    assert crypto.decrypt_secret(old) == "sk-before"


def test_new_writes_use_new_key(settings) -> None:
    """키가 있으면 새 암호문은 그 키만으로 풀리고, 옛 파생 키로는 안 풀린다."""
    settings.TENANT_SECRET_KEYS = [NEWER_KEY, NEW_KEY]

    sealed = crypto.encrypt_secret("sk-after")

    assert Fernet(NEWER_KEY).decrypt(sealed.encode()) == b"sk-after"
    for other in (Fernet(NEW_KEY), _legacy()):
        with pytest.raises(InvalidToken):
            other.decrypt(sealed.encode())


def test_without_keys_everything_stays_on_the_legacy_derivation(settings) -> None:
    """키가 없으면 지금과 같다 — 쓰기도 옛 파생 키로, 기동을 막지 않는다(경고 검사만)."""
    settings.TENANT_SECRET_KEYS = []

    sealed = crypto.encrypt_secret("sk-plain")

    assert _legacy().decrypt(sealed.encode()) == b"sk-plain"
    assert crypto.decrypt_secret(sealed) == "sk-plain"
    assert crypto.encrypt_secret("") == "" and crypto.decrypt_secret("") == ""


def test_malformed_key_is_a_system_check_error(settings) -> None:
    from django.core.checks import run_checks

    settings.TENANT_SECRET_KEYS = ["not-a-fernet-key"]

    ids = [m.id for m in run_checks() if m.id and m.id.startswith("flow_crypto.")]

    assert ids == ["flow_crypto.E001"]
    with pytest.raises(crypto.CryptoConfigError):
        crypto.encrypt_secret("x")


def test_missing_key_warns_only_outside_debug(settings) -> None:
    from django.core.checks import run_checks

    def ids() -> list[str]:
        return [m.id for m in run_checks() if m.id and m.id.startswith("flow_crypto.")]

    settings.TENANT_SECRET_KEYS = []
    settings.DEBUG = True
    assert ids() == []
    settings.DEBUG = False
    assert ids() == ["flow_crypto.W001"]
    settings.TENANT_SECRET_KEYS = [NEW_KEY]
    assert ids() == []


@pytest.mark.django_db
def test_rotation_reencrypts_all_rows(settings) -> None:
    """회전 뒤엔 모든 행이 새 키만으로 풀린다 — 평문은 그대로, 빈 칸은 그대로, 갱신 시각은 안 바뀐다."""
    tenant, config = _tenant_with_rows()
    stamp = TenantSecret.objects.get(tenant=tenant).updated_at
    settings.TENANT_SECRET_KEYS = [NEW_KEY]

    out = io.StringIO()
    call_command("rotate_secret_keys", stdout=out)

    config.refresh_from_db()
    fresh = Fernet(NEW_KEY)
    assert fresh.decrypt(config.llm_api_key.encode()) == b"sk-llm-1"
    assert fresh.decrypt(config.embed_api_key.encode()) == b"sk-embed-1"
    assert config.ocr_api_key == ""
    row = TenantSecret.objects.get(tenant=tenant)
    assert fresh.decrypt(row.ciphertext.encode()) == b"erp-secret-value"
    assert row.updated_at == stamp
    assert "다시 암호화 3건" in out.getvalue()

    again = io.StringIO()
    call_command("rotate_secret_keys", stdout=again)
    assert "다시 암호화 0건" in again.getvalue()  # 두 번째는 할 일이 없다


@pytest.mark.django_db
def test_rotation_moves_between_two_new_keys(settings) -> None:
    """키를 하나 더 만들어 앞에 두면(옛 새 키는 뒤에 남김) 그 키로 옮겨진다."""
    tenant, config = _tenant_with_rows()
    settings.TENANT_SECRET_KEYS = [NEW_KEY]
    call_command("rotate_secret_keys", stdout=io.StringIO())
    settings.TENANT_SECRET_KEYS = [NEWER_KEY, NEW_KEY]

    call_command("rotate_secret_keys", stdout=io.StringIO())

    row = TenantSecret.objects.get(tenant=tenant)
    assert Fernet(NEWER_KEY).decrypt(row.ciphertext.encode()) == b"erp-secret-value"


@pytest.mark.django_db
def test_dry_run_changes_nothing_and_reports_counts(settings) -> None:
    tenant, config = _tenant_with_rows()
    before = (TenantConfig.objects.get(pk=config.pk).llm_api_key, TenantSecret.objects.get(tenant=tenant).ciphertext)
    settings.TENANT_SECRET_KEYS = [NEW_KEY]

    out = io.StringIO()
    call_command("rotate_secret_keys", "--dry-run", stdout=out)

    after = (TenantConfig.objects.get(pk=config.pk).llm_api_key, TenantSecret.objects.get(tenant=tenant).ciphertext)
    assert after == before
    text = out.getvalue()
    assert "dry-run" in text and "다시 암호화 3건" in text and "복호화 실패 0건" in text


@pytest.mark.django_db
def test_rotation_writes_nothing_when_any_row_cannot_be_decrypted(settings) -> None:
    """복호화 실패가 하나라도 있으면 아무것도 쓰지 않고 멈춘다(되돌리기 어렵다) — dry-run 도 같은 보고."""
    tenant, config = _tenant_with_rows()
    TenantSecret.objects.create(tenant=tenant, name="BROKEN", ciphertext=Fernet(Fernet.generate_key()).encrypt(b"x").decode())
    before = list(TenantSecret.objects.order_by("name").values_list("name", "ciphertext"))
    settings.TENANT_SECRET_KEYS = [NEW_KEY]

    for args in (["--dry-run"], []):
        out = io.StringIO()
        with pytest.raises(CommandError, match="복호화 실패 1건"):
            call_command("rotate_secret_keys", *args, stdout=out)

    assert list(TenantSecret.objects.order_by("name").values_list("name", "ciphertext")) == before
    assert TenantConfig.objects.get(pk=config.pk).llm_api_key == config.llm_api_key


@pytest.mark.django_db
def test_rotation_refuses_without_a_new_key(settings) -> None:
    _tenant_with_rows()
    settings.TENANT_SECRET_KEYS = []

    with pytest.raises(CommandError, match="TENANT_SECRET_KEYS"):
        call_command("rotate_secret_keys", stdout=io.StringIO())


@pytest.mark.django_db
def test_provider_key_roundtrip(settings) -> None:
    """공급자 키(LLM·임베딩·OCR)가 새 키로 저장돼 실제 경계 변환(`_provider_from_config`)까지 평문으로 돌아온다."""
    from apps.agent.providers import _provider_from_config

    settings.TENANT_SECRET_KEYS = [NEW_KEY]
    tenant = Tenant.objects.create_with_key(name="Provider Co", raw_key="provider-co-key")
    config = TenantConfig.objects.get(tenant=tenant)
    config.llm_provider_type = "custom"
    config.llm_base_url = "https://llm.example/v1"
    config.llm_api_key = crypto.encrypt_secret("sk-roundtrip")
    config.save()

    config.refresh_from_db()
    assert Fernet(NEW_KEY).decrypt(config.llm_api_key.encode()) == b"sk-roundtrip"
    assert _provider_from_config(config, "m").api_key == "sk-roundtrip"


@pytest.mark.django_db
def test_forget_user_still_erases(settings) -> None:
    """키를 바꿔도 탈퇴(웹훅이 부르는 `forget_user`)는 그대로 멤버십·세션을 지운다."""
    from apps.tenants.members import forget_user
    from apps.tenants.models import Membership, RefreshToken, User
    from apps.tenants.refresh_tokens import issue_session

    settings.TENANT_SECRET_KEYS = [NEW_KEY]
    tenant = Tenant.objects.create_with_key(name="Forget Co", raw_key="forget-co-key")
    user = User.objects.create(iss="https://auth.sandcorp.co.kr", sub="sub-forget", acct=User.Acct.MEMBER)
    member = Membership.objects.create(user=user, tenant=tenant, role=Membership.ROLE_ADMIN)
    issue_session(member)
    TenantSecret.objects.create(tenant=tenant, name="K", ciphertext=crypto.encrypt_secret("keep-after-forget"))

    assert forget_user("https://auth.sandcorp.co.kr", "sub-forget") is True

    assert not User.objects.filter(sub="sub-forget").exists()
    assert not Membership.objects.exists() and not RefreshToken.objects.exists()
    assert crypto.decrypt_secret(TenantSecret.objects.get(tenant=tenant).ciphertext) == "keep-after-forget"
