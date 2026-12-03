"""Tenant 시크릿 대칭 암호화 (deep module).

Tenant가 입력한 provider API 키·테넌트 비밀(`TenantSecret`)을 저장 시 암호화한다. API 응답엔 평문을 절대 반환하지 않는다(write-only).

키(#439, F11) — `SECRET_KEY`에서 분리해 회전할 수 있게 했다:
- 설정 `TENANT_SECRET_KEYS`(환경변수 같은 이름, Fernet 키를 쉼표로) — **첫 키가 쓰기 키**, 나머지는 읽기 전용이다.
  새 키 만들기: ``python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"``.
- 옛 파생 키(`SECRET_KEY` → sha256 → Fernet)는 늘 읽기 전용 꼬리로 남는다 — 키를 켜기 전에 쓴 암호문이 그대로 풀린다.
- 키가 하나도 없으면 쓰기도 옛 파생 키다(지금까지와 같다). 기동을 막지 않고 시스템 검사 경고(`flow_crypto.W001`)만 낸다.
- 키를 바꿀 때: 새 키를 **앞에** 두고 옛 키는 목록에 남긴 채 `manage.py rotate_secret_keys`로 모든 행을 다시 암호화한 뒤에만 옛 키를 뺀다.
"""
import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from django.conf import settings
from django.core.checks import CheckMessage, Error, Warning

__all__ = ["CryptoConfigError", "InvalidToken", "check_secret_keys", "decrypt_secret", "encrypt_secret", "rewrap_secret", "write_key_decrypts"]


class CryptoConfigError(Exception):
    """`TENANT_SECRET_KEYS`의 키가 Fernet 키 모양이 아니다. 메시지에 키 값을 담지 않는다."""


def _legacy_fernet() -> Fernet:
    digest = hashlib.sha256(settings.SECRET_KEY.encode()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _configured() -> list[Fernet]:
    fernets: list[Fernet] = []
    for index, raw in enumerate(getattr(settings, "TENANT_SECRET_KEYS", None) or []):
        try:
            fernets.append(Fernet(raw.strip().encode()))
        except (ValueError, TypeError) as exc:
            raise CryptoConfigError(f"TENANT_SECRET_KEYS {index + 1}번째 값이 Fernet 키(urlsafe base64 32바이트)가 아니다") from exc
    return fernets


def _keyring() -> MultiFernet:
    return MultiFernet([*_configured(), _legacy_fernet()])


def encrypt_secret(plaintext: str) -> str:
    if not plaintext:
        return ""
    return _keyring().encrypt(plaintext.encode()).decode()


def decrypt_secret(ciphertext: str) -> str:
    if not ciphertext:
        return ""
    return _keyring().decrypt(ciphertext.encode()).decode()


def rewrap_secret(ciphertext: str) -> str:
    """암호문을 쓰기 키로 다시 암호화해 돌려준다(풀 수 없으면 `InvalidToken`). 이미 쓰기 키면 그대로 새 암호문이 나온다."""
    if not ciphertext:
        return ""
    return _keyring().rotate(ciphertext.encode()).decode()


def write_key_decrypts(ciphertext: str) -> bool:
    """이 암호문이 이미 쓰기 키로 봉인돼 있는지 — 회전이 건너뛸 행인지 가르는 데 쓴다."""
    try:
        (_configured() or [_legacy_fernet()])[0].decrypt(ciphertext.encode())
    except InvalidToken:
        return False
    return True


def check_secret_keys(app_configs: object = None, **kwargs: object) -> list[CheckMessage]:
    """키 모양이 틀리면 오류(E001), 운영(DEBUG 꺼짐)에서 키가 하나도 없으면 경고(W001 — 옛 파생 키로 계속 쓴다)."""
    try:
        configured = _configured()
    except CryptoConfigError as exc:
        return [Error(str(exc), hint="`Fernet.generate_key()`로 만든 키를 쉼표로 이어 적는다", id="flow_crypto.E001")]
    if configured or settings.DEBUG:
        return []
    return [
        Warning(
            "TENANT_SECRET_KEYS 가 없다 — 테넌트 비밀이 SECRET_KEY 파생 키로만 암호화된다(SECRET_KEY 를 바꾸면 풀 수 없다)",
            hint="키를 만들어 TENANT_SECRET_KEYS 에 넣고 `manage.py rotate_secret_keys --dry-run` 으로 확인한 뒤 실행한다",
            id="flow_crypto.W001",
        )
    ]
