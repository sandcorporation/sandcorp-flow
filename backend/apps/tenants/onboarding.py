"""온보딩 — 멤버십 없는 member가 조직(Tenant)을 만든다 (#41, deep module).

- `create_tenant_for(user, name, slug)` : 조직 + 그 사람의 Admin 멤버십을 한 트랜잭션에 만든다.
  이름·slug 형식/중복, 사용자당 생성 상한을 검사하고 어긋나면 `OnboardingRejected`.
- `allow_attempt(ip)`                    : IP당 시간당 시도 상한(Redis 고정 윈도우).
- `client_ip(request)`                   : 프록시 뒤에서 클라이언트 IP.

체험 턴(`TRIAL_TURNS`)은 계정마다 처음 만든 조직만 받는다(#570) — 뒤에 만든 조직은 0이다. 챗 설정은 기존 그대로 만든다. 기본 흐름은 #23 몫이다.
"""

from __future__ import annotations

import secrets
from typing import Literal

from django.conf import settings
from django.db import IntegrityError, transaction
from django.http import HttpRequest
from django.utils import timezone

from apps.core.db_errors import violated_constraint
from apps.tenants.models import Membership, Tenant, User
from apps.tenants.slug import is_valid_slug, normalize_slug

MAX_NAME_LEN = 255
RATE_WINDOW_SECONDS = 3600

# 「옮길 체험이 지금 살아 있다」는 표지(#598). 체험 세션 쿠키(`sf_try`)는 경로가 /api/try/ 라 조직 만들기 요청에 실리지 않는다 —
# 체험 세션을 확인한 응답이 이 표지를 따로 싣고, 조직 만들기가 읽는다. 위조해도 얻는 것은 자기 조직의 시드 흐름 하나뿐이다.
CLAIMABLE_COOKIE = "try_claimable"
CLAIMABLE_COOKIE_PATH = "/api/auth/member/tenants"
CLAIMABLE_MAX_AGE_SECONDS = 600  # 로그인 표(10분)와 같다


def seeds_default_flow(*, claim_ticket: bool, claimable_session: bool) -> bool:
    """새 조직에 시드 기본 흐름을 심는가. 심지 않는 것은 **옮길 체험 흐름이 실제로 있을 때뿐**이다 — 그 흐름이 기본 흐름이 된다(#494).
    옮기기 로그인 표를 들고 와도 옮길 체험이 없으면(만료·이미 옮김·다른 길로 온 온보딩) 다른 조직처럼 기본 흐름을 심는다."""
    return not (claim_ticket and claimable_session)

RejectReason = Literal["name_invalid", "slug_invalid", "slug_taken", "limit_reached"]

REJECT_MESSAGES: dict[RejectReason, str] = {
    "name_invalid": "조직 이름을 1~255자로 입력해 주세요.",
    "slug_invalid": "주소는 한글·영문·숫자와 하이픈(-)만 쓸 수 있습니다(앞뒤·연속 하이픈, 예약어 제외).",
    "slug_taken": "이미 사용 중인 주소입니다.",
    "limit_reached": "한 계정으로 만들 수 있는 조직 수를 모두 사용했습니다.",
}


class OnboardingRejected(Exception):
    def __init__(self, reason: RejectReason) -> None:
        super().__init__(reason)
        self.reason: RejectReason = reason

    @property
    def message(self) -> str:
        return REJECT_MESSAGES[self.reason]


DEFAULT_WELCOME_MESSAGE = "안녕하세요. 무엇을 도와드릴까요?"
BRAND_NAME_MAX = 100  # TenantConfig.brand_name 최대 길이


def create_organization(
    name: str, *, raw_key: str | None = None, slug: str | None = None, created_by: User | None = None,
    seed_default_flow: bool = True,
) -> Tenant:
    """조직 생성 서비스 한 곳(#534) — 온보딩·운영자 화면이 같은 길로 만든다.

    조직과 설정(브랜드 텍스트=조직 이름, 환영 문구 기본값)을 **한 트랜잭션**에 넣는다 — 손님 위젯 첫 화면이 비지 않게.
    ``seed_default_flow=False`` 는 체험 흐름을 옮겨 올 조직(#494). 바깥 트랜잭션 안에서 불러도 된다.
    """
    from apps.flows.defaults import ensure_default_flow

    with transaction.atomic():
        tenant = Tenant.objects.create_with_key(
            name=name, raw_key=raw_key or secrets.token_urlsafe(32),
            brand_name=name[:BRAND_NAME_MAX], welcome_message=DEFAULT_WELCOME_MESSAGE,
        )
        if slug is not None or created_by is not None:
            tenant.slug = slug
            tenant.created_by = created_by
            tenant.save(update_fields=["slug", "created_by"])
        if seed_default_flow:
            ensure_default_flow(tenant.id)
    return tenant


def create_tenant_for(user: User, name: str, slug: str, *, seed_default_flow: bool = True) -> Membership:
    """조직 + Admin 멤버십. ``seed_default_flow=False`` 는 체험 흐름을 옮겨 올 조직(#494) — 시드 기본 흐름을 만들지 않는다."""
    clean_name = (name or "").strip()
    clean_slug = normalize_slug(slug)
    if not clean_name or len(clean_name) > MAX_NAME_LEN:
        raise OnboardingRejected("name_invalid")
    if not is_valid_slug(clean_slug):
        raise OnboardingRejected("slug_invalid")
    if Tenant.objects.filter(created_by=user).count() >= settings.TENANT_CREATE_LIMIT_PER_USER:
        raise OnboardingRejected("limit_reached")
    # 조직 이름은 겹쳐도 된다 — 서비스 전체 유일은 slug(공개 주소)만이다(#402).
    if Tenant.objects.filter(slug__iexact=clean_slug).exists():
        raise OnboardingRejected("slug_taken")
    try:
        with transaction.atomic():
            tenant = create_organization(
                clean_name, slug=clean_slug, created_by=user, seed_default_flow=seed_default_flow
            )
            if not _grant_trial(user):
                tenant.trial_turns_remaining = 0
                tenant.trial_not_granted = True
                tenant.save(update_fields=["trial_turns_remaining", "trial_not_granted"])
            return Membership.objects.create(user=user, tenant=tenant, role=Membership.ROLE_ADMIN)
    except IntegrityError as exc:
        # 검사와 저장 사이에 같은 slug가 먼저 들어온 경우(unique 제약이 최종 판정). 다른 제약 위반은 그대로 올린다(#459).
        if "slug" not in violated_constraint(exc):
            raise
        raise OnboardingRejected("slug_taken") from None


def _grant_trial(user: User) -> bool:
    """이 계정이 아직 받지 않았으면 받은 것으로 적고 True. 조건부 UPDATE 하나라 동시에 만들어도 한쪽만 True 다 —
    늦은 쪽은 앞선 트랜잭션의 커밋을 기다렸다 다시 판정한다. 조직 생성이 되돌려지면 이 기록도 되돌려진다."""
    from apps.tenants.trial_history import already_received

    if already_received(user):  # 탈퇴 전에 받은 이메일로 다시 가입했다 — 새 계정에는 무료 몫을 주지 않는다(#600)
        return False
    return User.objects.filter(pk=user.pk, trial_granted_at__isnull=True).update(trial_granted_at=timezone.now()) == 1


def client_ip(request: HttpRequest) -> str:
    """X-Forwarded-For에서 우리 프록시들이 덧붙인 값만 믿는다. 프록시 N단(`TRUSTED_PROXY_COUNT`, 운영은
    NPM→nginx 2단)이면 끝에서 N번째가 첫 프록시가 본 클라이언트 IP다 — 그 앞은 클라이언트가 위조할 수 있다.
    XFF가 없으면 REMOTE_ADDR."""
    hops = max(1, settings.TRUSTED_PROXY_COUNT)
    forwarded = [p.strip() for p in request.META.get("HTTP_X_FORWARDED_FOR", "").split(",") if p.strip()]
    if forwarded:
        return forwarded[-hops] if len(forwarded) >= hops else forwarded[0]
    return request.META.get("REMOTE_ADDR", "") or "unknown"


def attempt_retry_after(ip: str) -> int:
    """온보딩 시도 한도가 풀리기까지 남은 초(#460)."""
    from apps.chat.sse import get_redis_client
    from apps.core.retry import key_ttl

    return key_ttl(get_redis_client(), f"ratelimit:onboarding:{ip}", RATE_WINDOW_SECONDS)


def allow_attempt(ip: str) -> bool:
    from apps.chat.sse import get_redis_client

    r = get_redis_client()
    key = f"ratelimit:onboarding:{ip}"
    count = r.incr(key)
    if count == 1:
        r.expire(key, RATE_WINDOW_SECONDS)
    # redis-py 스텁은 incr 반환을 동기/비동기 합 타입으로 적는다 — 동기 클라이언트라 실제로는 int.
    return int(count) <= settings.ONBOARDING_RATE_LIMIT_PER_HOUR  # pyright: ignore[reportArgumentType]
