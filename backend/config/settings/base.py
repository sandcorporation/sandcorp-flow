import os
from decimal import Decimal
from pathlib import Path
from dotenv import load_dotenv

load_dotenv()

BASE_DIR = Path(__file__).resolve().parent.parent.parent

SECRET_KEY = os.environ.get("SECRET_KEY", "dev-secret-key-change-in-production")

INSTALLED_APPS = [
    "django.contrib.contenttypes",
    "django.contrib.auth",
    "corsheaders",
    "apps.tenants",
    "apps.chat",
    "apps.rag",
    "apps.memory",
    "apps.core",
    "apps.escalation",
    "apps.events",
    "apps.usage",
    "apps.flows",
    "apps.mcp",
]

MIDDLEWARE = [
    "corsheaders.middleware.CorsMiddleware",
    "django.middleware.common.CommonMiddleware",
]

ROOT_URLCONF = "config.urls"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
            ],
        },
    },
]

WSGI_APPLICATION = "config.wsgi.application"

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": os.environ.get("DB_NAME", "sandcorp_flow"),
        "USER": os.environ.get("DB_USER", "postgres"),
        "PASSWORD": os.environ.get("DB_PASSWORD", "postgres"),
        "HOST": os.environ.get("DB_HOST", "localhost"),
        "PORT": os.environ.get("DB_PORT", "5432"),
    }
}

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"

# 이벤트 파이프라인(relay·consumer/bridge) 흐름을 docker logs에서 보려면 INFO를 stdout으로
# 내보내야 한다(Django 기본은 WARNING+만). 관리 명령(relay/consume_events)이 별도 프로세스로
# 도므로 stream 핸들러로 표준출력에 찍는다.
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "events": {"format": "%(asctime)s %(levelname)s %(name)s %(message)s"},
    },
    "handlers": {
        "console": {"class": "logging.StreamHandler", "formatter": "events"},
    },
    # propagate=True여도 apps.events에 핸들러가 있어 lastResort가 비활성 → 이중 출력 없음.
    # root엔 핸들러가 없어 prod는 한 줄만, 테스트는 pytest caplog(root)가 캡처한다.
    "loggers": {
        "apps.events": {"handlers": ["console"], "level": "INFO", "propagate": True},
        # MCP 토큰 거절 사유 경고(`apps.mcp.auth_log`)를 시각·수준과 함께 찍는다 — 운영 확인 장치가 이 줄을 읽는다.
        "apps.mcp": {"handlers": ["console"], "level": "INFO", "propagate": True},
    },
}

AUTH_USER_MODEL = "tenants.Operator"

LANGUAGE_CODE = "en-us"
TIME_ZONE = "UTC"
USE_TZ = True

# Redis
REDIS_URL = os.environ.get("REDIS_URL", "redis://localhost:6379/0")

# 공개 흐름 보기(#39, 익명 읽기 전용 GET) — IP당 분당 요청 수. 응답은 60초 캐시되므로 사람이 보는 데는 넉넉하다.
PUBLIC_FLOW_RATE_LIMIT_PER_MINUTE = int(os.environ.get("PUBLIC_FLOW_RATE_LIMIT_PER_MINUTE", "60"))

# 시험 대화 SSE(``stream_test_turn``) 하트비트 — 노드 이벤트가 없는 동안 이 간격(초)마다 SSE 주석 줄을 보낸다(#253).
# LLM 호출이 길어도 nginx·NPM 같은 중간 프록시가 유휴 연결로 보고 끊지 않게 한다. 운영 턴 SSE(/api/chat/stream)와 무관.
TEST_SSE_HEARTBEAT_SECONDS = float(os.environ.get("TEST_SSE_HEARTBEAT_SECONDS", "15"))

# 공개 Self-Signup 레이트리밋 — IP당 윈도우(기본 1시간) 1회(성공 가입만 소비, ADR-0025)
SIGNUP_RATE_LIMIT_WINDOW_SECONDS = int(os.environ.get("SIGNUP_RATE_LIMIT_WINDOW_SECONDS", "3600"))

# Event pipeline (Transactional Outbox + EventBus). 단일 글로벌 내구 스트림(테스트는 격리).
EVENTS_TOPIC = os.environ.get("EVENTS_TOPIC", "events.session")

# Celery — 배치(ingest/OCR/community/webhook/memory)만 담당. chat은 taskiq 전담(ADR-0024).
CELERY_BROKER_URL = REDIS_URL
# /api/health 가 생존 신호(apps/core/heartbeat.py)를 확인할 역할 — 운영 compose 만 채운다(#362).
HEALTH_REQUIRED_WORKERS = [r.strip() for r in os.environ.get("HEALTH_REQUIRED_WORKERS", "").split(",") if r.strip()]
CELERY_RESULT_BACKEND = REDIS_URL
CELERY_TASK_SERIALIZER = "json"
CELERY_ACCEPT_CONTENT = ["json"]

# OpenRouter
OPEN_ROUTER_API_KEY = os.environ.get("OPEN_ROUTER_API_KEY", "")
OPEN_ROUTER_DEFAULT_MODEL = os.environ.get("OPEN_ROUTER_DEFAULT_MODEL", "openrouter/owl-alpha")
OPEN_ROUTER_BASE_URL = os.environ.get("OPEN_ROUTER_BASE_URL", "https://openrouter.ai/api/v1")

# 플랫폼 기본 Provider 폴백(OpenRouter LLM + ollama 임베딩)을 켤지 여부.
# dev에서만 True(개발 편의), prod(GPU 없는 운영 서버(A1))는 False로 두어 Tenant가 자기
# LLM·Embedding Provider를 설정하지 않으면 거부한다(ADR-0012). dev.py/prod.py에서 명시.
# base 기본은 안전하게 False(미설정 환경에서 실수로 플랫폼 비용을 떠안지 않도록).
PLATFORM_DEFAULT_PROVIDERS_ENABLED = False

# 테넌트가 넣은 URL(웹 문서·웹훅·custom Provider)이 내부망·사설·루프백·메타데이터 주소에 닿아도 되는가(#108).
# dev·test만 True(fake-llm·ollama·로컬 시험 서버). 기본과 운영은 False — 공용 주소만, 해석한 IP를 검사해 연결.
OUTBOUND_PRIVATE_ALLOWED = False

# 플랫폼 키(ADR-0026 「플랫폼 키는 OpenAI 하나」)와 체험 한도(Trial Quota, #41).
# 자기 LLM Provider가 없는 테넌트는 체험 턴이 남아 있는 동안만 플랫폼 OpenAI 키로 돈다.
# dev(PLATFORM_DEFAULT_PROVIDERS_ENABLED=True)는 이 경로를 타지 않고 기존 fake-llm/ollama 폴백을 쓴다.
# 키가 비어 있으면 체험 테넌트의 챗은 방문자에게 정중한 문구로 멈추고 관리 화면이 「준비되지 않음」을 알린다.
PLATFORM_OPENAI_API_KEY = os.environ.get("PLATFORM_OPENAI_API_KEY", "")
PLATFORM_OPENAI_BASE_URL = os.environ.get("PLATFORM_OPENAI_BASE_URL", "https://api.openai.com/v1")
PLATFORM_LLM_MODEL = os.environ.get("PLATFORM_LLM_MODEL", "gpt-4o-mini")
# 차원은 OpenAI `dimensions` 인자로 테넌트 embed_dim(기본 1024)에 맞춘다 — 인덱스·재구축 규칙 그대로.
PLATFORM_EMBED_MODEL = os.environ.get("PLATFORM_EMBED_MODEL", "text-embedding-3-small")
TRIAL_TURNS = int(os.environ.get("TRIAL_TURNS", "200"))
# Try Session 체험 테넌트의 수명(#134, ADR-0030). 이 시간이 지나면 prune_try_tenants가 테넌트째 지운다.
TRY_TENANT_TTL_HOURS = int(os.environ.get("TRY_TENANT_TTL_HOURS", "24"))
# Try Session 공개 API 한도(#135, ADR-0030). 날짜는 TRY_QUOTA_TIMEZONE(기본 Asia/Seoul) 기준 하루.
TRY_SESSION_TURNS = int(os.environ.get("TRY_SESSION_TURNS", "20"))  # 세션(체험 테넌트)당 시험 대화 턴
TRY_SESSIONS_PER_IP_PER_DAY = int(os.environ.get("TRY_SESSIONS_PER_IP_PER_DAY", "3"))
TRY_QUOTA_TIMEZONE = os.environ.get("TRY_QUOTA_TIMEZONE", "Asia/Seoul")
# 쿠키로 쓰는 요청(POST·PUT·PATCH)의 Origin 허용 목록(쉼표). 비어 있어도 같은 호스트 Origin은 허용한다.
TRY_ALLOWED_ORIGINS = [o.strip() for o in os.environ.get("TRY_ALLOWED_ORIGINS", "").split(",") if o.strip()]

# 온보딩(member가 조직을 만든다, #41) 남용 방지: 사용자당 만들 수 있는 조직 수, IP당 시간당 시도 수.
TENANT_CREATE_LIMIT_PER_USER = int(os.environ.get("TENANT_CREATE_LIMIT_PER_USER", "3"))
ONBOARDING_RATE_LIMIT_PER_HOUR = int(os.environ.get("ONBOARDING_RATE_LIMIT_PER_HOUR", "10"))
# X-Forwarded-For를 덧붙이는 우리 프록시 단수(클라이언트 IP 판정). 운영은 NPM→nginx 2단(prod.py).
TRUSTED_PROXY_COUNT = int(os.environ.get("TRUSTED_PROXY_COUNT", "1"))

# 챗 응답 토큰 스트리밍(PRD-chat-token-streaming) 킬스위치. 기본 on — 답변을 토큰 델타로 실시간
# 흘린다. off면 현행 one-shot(complete_structured)으로 동작한다. provider가 부분 구조화 스트리밍을
# 불안정하게 처리할 때 ops가 전면 끌 수 있는 안전판.
CHAT_STREAMING_ENABLED = os.environ.get("CHAT_STREAMING_ENABLED", "true").lower() == "true"

# Ollama (embedding)
OLLAMA_BASE_URL = os.environ.get("OLLAMA_BASE_URL", "http://localhost:11434")
OLLAMA_EMBED_MODEL = os.environ.get("OLLAMA_EMBED_MODEL", "bge-m3")
OLLAMA_TIMEOUT = float(os.environ.get("OLLAMA_TIMEOUT", "60.0"))

# GraphRAG Knowledge Graph는 Postgres+pgvector(GraphStore)에 흡수됨(ADR-0021) — Neo4j 제거.
# GraphRAG entity/relation extraction model (platform-level, separate from tenant chat model)
GRAPH_EXTRACTION_MODEL = os.environ.get("GRAPH_EXTRACTION_MODEL", OPEN_ROUTER_DEFAULT_MODEL)

# JWT signing key (derived from SECRET_KEY)
JWT_SIGNING_KEY = SECRET_KEY

# sandcorp-auth Resource Token 검증(ADR-0028, #20). 규칙은 ADR-0028 「고객 토큰 검증」.
# 인증·계정 주소는 기본값이 없다(#465) — 운영(prod.py)은 `config.settings.required.REQUIRED_ENV` 가 비어 있으면 부팅을 막고,
# 개발·시험(dev.py)은 가짜 값을 채운다. 환경 변수가 빠진 배포가 조용히 다른 환경의 값을 쓰지 않게.
AUTH_ISSUER = os.environ.get("AUTH_ISSUER", "")
AUTH_JWKS_URL = os.environ.get("AUTH_JWKS_URL", f"{AUTH_ISSUER}/.well-known/jwks.json")
# 이 서비스의 리소스(`aud`). 사이트 원점(메타데이터 주소)은 여기서 뽑는다.
AUTH_RESOURCE = os.environ.get("AUTH_RESOURCE", "")
# MCP 서버(`/mcp`, #74)의 리소스(`aud`). API와 다른 리소스라 API 토큰은 /mcp에서, MCP 토큰은 /api에서 거부된다.
AUTH_MCP_RESOURCE = os.environ.get("AUTH_MCP_RESOURCE", "")
# 대표 계정 username. 비어 있으면 대표 토큰(acct 없음)은 모두 거부된다.
AUTH_OWNER_SUB = os.environ.get("AUTH_OWNER_SUB", "")
# 관리 화면 Operator 로그인 — sandcorp-auth 기밀 클라이언트(#21).
AUTH_CLIENT_ID = os.environ.get("AUTH_CLIENT_ID", "")
AUTH_CLIENT_SECRET = os.environ.get("AUTH_CLIENT_SECRET", "")
# sandcorp-auth에 등록한 값과 문자 하나까지 같아야 한다.
AUTH_REDIRECT_URI = os.environ.get("AUTH_REDIRECT_URI", "")
AUTH_AUTHORIZE_URL = os.environ.get("AUTH_AUTHORIZE_URL", f"{AUTH_ISSUER}/authorize")
AUTH_TOKEN_URL = os.environ.get("AUTH_TOKEN_URL", f"{AUTH_ISSUER}/token")
# 콜백이 끝나면 돌아갈 관리 화면(거절이면 ?login_error=<사유>를 붙인다).
AUTH_LOGIN_REDIRECT = os.environ.get("AUTH_LOGIN_REDIRECT", "/admin-ui/operator")
# 일반 사용자(고객) 로그인 콜백 뒤 돌아갈 화면(#40). `?select_tenant=1`·`?onboarding=1`·`?login_error=`가 붙는다.
AUTH_MEMBER_REDIRECT = os.environ.get("AUTH_MEMBER_REDIRECT", "/admin-ui/tenant")
# 「이 흐름으로 가입」(#42) 로그인이 돌아올 화면 — 체험 사본을 옮길 테넌트를 고른다.
AUTH_TRY_CLAIM_REDIRECT = os.environ.get("AUTH_TRY_CLAIM_REDIRECT", "/admin-ui/try/claim")
# 탈퇴 웹훅(/api/auth/webhook, #55) 서명 비밀. 비면 웹훅을 모두 거부(503)한다.
AUTH_WEBHOOK_SECRET = os.environ.get("AUTH_WEBHOOK_SECRET", "")

# ── sandcorp-kit(#428) ──────────────────────────────────────────────────────────
# 단계 A: 키트는 MCP Bearer 검증기와 Origin 허용 목록만 쓴다. 사람 로그인·세션·refresh·쿠키는 그대로(IdP + sandcorp-authkit).
# 키트 앱은 flow 표를 건드리지 않는다 — Membership·FederatedSubject 투영 없음. kit_mcp 는 MCP 엔진(단계 B, F05)이 쓴다.
# kit_usage(#714)는 사용량·한도의 정본이다. 행이 붙는 키트 Tenant 는 apps/usage/kit.py 가 처음 셀 때 만든다.
# kit_auth 가 kit_perm 모델을 import 하므로 perm 도 켠다(PERM 설정은 두지 않는다 — 키트 역할을 쓰지 않는다).
INSTALLED_APPS += ["sandcorp_kit.core", "sandcorp_kit.audit", "sandcorp_kit.perm", "sandcorp_kit.auth", "sandcorp_kit.mcp", "sandcorp_kit.usage"]


def env_list(name: str, default: list[str]) -> list[str]:
    """쉼표로 나눈 환경변수. 설정돼 있으면(빈 문자열 포함) 그 값만 쓰고, 없으면 `default`."""
    raw = os.environ.get(name)
    if raw is None:
        return list(default)
    return [item.strip() for item in raw.split(",") if item.strip()]


# MCP `Origin` 허용 목록 — scheme 포함 정확한 값. `Origin` 헤더가 없는 요청(서버 커넥터)은 통과한다. 늘 켜 있다.
FLOW_MCP_ALLOWED_ORIGINS = env_list("FLOW_MCP_ALLOWED_ORIGINS", ["https://claude.ai"])

# 테넌트 비밀(공급자 API 키·TenantSecret) 암호화 키(#439) — Fernet 키를 쉼표로, 첫 키가 쓰기 키. 비면 SECRET_KEY 파생 키로 쓴다(옛 암호문은 늘 풀린다).
TENANT_SECRET_KEYS = env_list("TENANT_SECRET_KEYS", [])

# 탈퇴 이력(무료 대화 지급) 이메일 해시의 전용 키(#630) — 쉼표로 여러 개, 첫 키가 쓰기 키. 비면 SECRET_KEY 로 쓴다.
TRIAL_HISTORY_KEYS = env_list("TRIAL_HISTORY_KEYS", [])

# 키트 메일 가드(kit_core.E141 — 메일을 쓰든 안 쓰든 `manage.py check` 가 본다). flow 는 메일을 보내지 않는다.
MAILERS = {"default": {"BACKEND": "sandcorp_kit.core.mail.GuardedBackend"}}

from apps.mcp.server_info import INSTRUCTIONS as _MCP_INSTRUCTIONS, SERVER_INFO as _MCP_SERVER_INFO  # noqa: E402

# ── 사용량·한도(kit_usage, #714) ──────────────────────────────────────────────
# 분 창 요청 수 규칙은 redis 로 센다(REQUESTS_BACKEND=cache).
KIT_STATE_BACKENDS = {"cache": "redis"}
KIT_STATE_REDIS_URL = REDIS_URL


def _chat_per_minute(key: str, env: str, default: str, scope: str) -> dict:
    return {
        "key": key, "limit": int(os.environ.get(env, default)), "scope": scope,
        "window": "minute", "entry": "http", "call_types": ["chat_message"],
    }


USAGE_RULES = [
    # 공개 챗 메시지(/chatbot/{slug}/ 남용·비용 고갈 가드) — 방문자·조직·(조직, IP)당 분당 수.
    _chat_per_minute("chat.visitor", "CHAT_RATE_LIMIT_PER_VISITOR", "20", "key:visitor"),
    _chat_per_minute("chat.tenant", "CHAT_RATE_LIMIT_PER_TENANT", "300", "tenant"),
    # visitor_id 를 바꿔 가며 보내는 폭주를 막는다(#696). 사무실 한 IP 의 여러 방문자도 넉넉하게.
    _chat_per_minute("chat.ip", "CHAT_RATE_LIMIT_PER_IP", "60", "key:ip"),
    # 체험 전체의 하루 비용 상한(ADR-0030). limit 단위는 마이크로달러.
    {
        "key": "try.daily_cost", "measure": "cost_usd", "window": "day", "call_types": ["try_turn"],
        "limit": int(Decimal(os.environ.get("TRY_DAILY_BUDGET_USD", "5")) * 1_000_000),
    },
]

from apps.usage.price_table import load_prices  # noqa: E402

SANDCORP_KIT = {
    # 사용량의 하루는 한국의 하루다(#596). 돈은 USD 로 저장한다.
    "USAGE": {"TZ": "Asia/Seoul", "PRICES": load_prices(), "REQUESTS_BACKEND": "cache", "RULES": USAGE_RULES},
    "EMAIL_BACKEND": "django.core.mail.backends.smtp.EmailBackend",  # Django 기본값 그대로
    "TENANCY": "multi",  # 키트 TenantMiddleware 는 넣지 않으므로 키트 테넌트 문맥은 늘 없다
    "AUDIT": {"IP_STORAGE": "truncate"},  # 보안 기록의 IP 는 IPv4 /24·IPv6 /48 로 줄여 남긴다
    "AUTH": {
        "MODES": ["resource_server"],  # 키트 세션 로그인·인가 서버 끔
        "TRUSTED_ISSUERS": [
            {
                "iss": AUTH_ISSUER,
                "jwks_uri": AUTH_JWKS_URL,
                "audience": AUTH_MCP_RESOURCE,
                "algorithms": ["EdDSA"],  # authkit 과 같게(키트 기본은 RS256 도 받는다)
                "typ": "jwt",  # sandcorp-auth 는 액세스 토큰 헤더 typ 을 "JWT" 로 낸다
            }
        ],
    },
    "MCP": {
        "RESOURCE": AUTH_MCP_RESOURCE,
        "ALLOWED_ORIGINS": FLOW_MCP_ALLOWED_ORIGINS,
        "SERVER_NAME": _MCP_SERVER_INFO["name"],
        "SERVER_VERSION": _MCP_SERVER_INFO["version"],
        "INSTRUCTIONS": _MCP_INSTRUCTIONS,
        # 인증은 flow 뷰가 이미 끝냈다 — 해석기는 그 결과를 주체로 옮길 뿐이다.
        "PRINCIPAL_RESOLVER": "apps.mcp.kit_bridge.resolve_principal",
        "LIST": "all",  # tools/list 는 스코프와 무관하게 전부(호출 때 막는다)
        # `AUDIT_ARGS`(도구별 호출 감사 인자 제한)는 쓰지 않는다 — 키트 호출 감사 행이 없고, flow 는 `McpAuditEvent.arguments`를 4000자로 자른다.
        "CALL_AUDIT": "apps.mcp.kit_bridge.FlowCallAudit",  # 키트 호출 감사 행(mcp.tool.called) 대신 flow 의 McpAuditEvent 자리
    },
}

# CORS
CORS_ALLOW_ALL_ORIGINS = True

# Media
MEDIA_ROOT = BASE_DIR / "media"
MEDIA_URL = "/media/"

# 스캔 PDF의 vision OCR 비용 통제 — 한 문서에서 OCR할 최대 페이지 수(초과분은 생략).
OCR_MAX_PAGES = int(os.environ.get("OCR_MAX_PAGES", "30"))

# MCP 쓰기 감사 로그(#208) 보존 일수 — `prune_mcp_audit`(호스트 cron, 하루 한 번)가 이보다 오래된 행을 지운다.
MCP_AUDIT_RETENTION_DAYS = int(os.environ.get("MCP_AUDIT_RETENTION_DAYS", "180"))

# 모델 단가 일일 대조(#236, `check_model_prices`) — 실제 사용된 모델을 보는 기간, 단가 차이 허용 비율, 선택 웹훅.
PRICE_CHECK_RECENT_DAYS = int(os.environ.get("PRICE_CHECK_RECENT_DAYS", "7"))
PRICE_CHECK_TOLERANCE = Decimal(os.environ.get("PRICE_CHECK_TOLERANCE", "0.01"))
PRICE_ALERT_WEBHOOK_URL = os.environ.get("PRICE_ALERT_WEBHOOK_URL", "")
PRICE_ALERT_WEBHOOK_TYPE = os.environ.get("PRICE_ALERT_WEBHOOK_TYPE", "generic")  # discord | slack | generic

# 공개 API 문서(/api/docs·/api/openapi.json). 운영(prod.py)에서만 끈다(#301).
API_DOCS_ENABLED = True

# 운영 오류 수집(GlitchTip, #308) — SENTRY_DSN 이 있을 때만 켠다(dev·시험은 비어 있어 꺼짐).
# 모든 프로세스(api·celery·taskiq 워커·events·관리 명령)가 settings 를 거치므로 여기 한 줄로 다 켜진다.
from apps.core.observability import configure_sentry  # noqa: E402

configure_sentry()
