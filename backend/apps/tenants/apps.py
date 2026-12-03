from django.apps import AppConfig


class TenantsConfig(AppConfig):
    name = "apps.tenants"
    label = "tenants"

    def ready(self) -> None:
        # 테넌트 비밀 가림(#33): 모든 로그 기록의 메시지·예외 본문에서 이 프로세스가 본 비밀 값을 가린다.
        from apps.tenants.tenant_secrets import install_log_redaction

        install_log_redaction()

        # 암호화 키 검사(#439): 키 모양 오류(E001)·운영에서 키 없음 경고(W001).
        from django.core.checks import register

        from apps.tenants.crypto import check_secret_keys

        register(check_secret_keys)
