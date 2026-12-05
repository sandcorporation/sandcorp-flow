"""Try Session 쿠키·한도(Try Session 2/2, #135, ADR-0030) — deep module.

``create_try_tenant``(#134) 위에 공개 API가 쓰는 세 가지를 얹는다.

- **세션 쿠키**: 「고쳐 보기」마다 추측 불가 ID(``secrets.token_urlsafe(32)``)를 만들어 쿠키로 주고, DB에는 SHA-256만
  둔다(``TrySession.token_hash``). 쿠키 → 세션 → 체험 테넌트가 정해지고, 나머지 범위 검사는 테넌트 단위 기존 것이 한다.
- **IP당 하루 세션 수**: ``admit_ip`` — ``INSERT … ON CONFLICT DO UPDATE … WHERE count < 한도 RETURNING``. 한 문장이라
  동시 요청이 몰려도 한도를 넘지 않는다. IP는 ``SECRET_KEY`` HMAC으로만 둔다.
- **전체 하루 비용**: kit_usage 규칙 ``try.daily_cost``(#714). 시험 대화 전에 ``budget_open``(누적 < 상한)을 보고,
  턴 뒤 ``record_turn_spend``로 그 턴의 호출을 센다 — 그래서 상한은 **진행 중인 턴들만큼 넘을 수 있다**
  (보통 한 턴). 체험 공용 키트 테넌트에 세므로 체험 테넌트 정리와 무관하게 남는다.
- **세션당 턴**: 체험 테넌트의 ``trial_turns_remaining``을 ``TRY_SESSION_TURNS``(20)로 두고 기존 ``trial.admit_turn``을
  그대로 탄다(dev 폴백 ``PLATFORM_DEFAULT_PROVIDERS_ENABLED``이면 세지 않는다 — 운영은 꺼져 있다).

IP당 세션 수의 날짜는 ``TRY_QUOTA_TIMEZONE``(기본 Asia/Seoul), 비용의 날짜는 ``USAGE["TZ"]``(Asia/Seoul)의 하루다.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import hmac
import secrets
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db import connection, transaction
from django.utils import timezone
from sandcorp_kit.usage import service
from sandcorp_kit.usage.errors import UsageLimitExceeded
from sandcorp_kit.usage.values import Amounts, Usage

from apps.core.retry import format_wait_approx
from apps.flows import services
from apps.flows.schema import JSON
from apps.flows.services import DraftResult, FlowServiceError
from apps.tenants.models import Tenant, TryIpDay, TrySession
from apps.usage.kit import in_try_pool
from apps.usage.pricing import canonical_model

COOKIE_NAME = "sf_try"
COOKIE_PATH = "/api/try/"

# 사유 코드(기계용). 상태 코드는 apps.flows.api._STATUS_BY_CODE.
NO_SESSION = "try_no_session"
IP_LIMIT = "try_ip_limit"
BAD_ORIGIN = "try_bad_origin"
UNKNOWN_TEMPLATE = "unknown_template"
TURNS_EXHAUSTED = "try_turns_exhausted"
DAILY_BUDGET = "try_daily_budget"
UNAVAILABLE = "try_unavailable"

TURNS_EXHAUSTED_NOTE = "이 체험의 대화를 다 썼어요. 가입하면 내 흐름으로 계속 시험할 수 있어요."
DAILY_BUDGET_NOTE = "오늘 체험 대화가 모두 찼어요. 내일 다시 찾아 주세요. 편집은 계속할 수 있어요."
UNAVAILABLE_NOTE = "지금은 체험 대화를 준비하고 있어요. 잠시 후 다시 찾아 주세요."


class TryRefused(FlowServiceError):
    """공개 체험 API의 거부. ``code``는 위 사유 코드 중 하나. 429 는 ``retry_after``(초)를 싣는다."""

    retry_after: int | None = None


@dataclass(frozen=True)
class Started:
    raw_token: str
    session: TrySession
    template: str
    expires_at: dt.datetime
    turns_remaining: int
    draft: DraftResult | None = None  # ``graph``를 실어 만들었으면 그 초안 저장 결과(DraftResult)


# ── 날짜·해시 ────────────────────────────────────────────────────────────────

def quota_day(now: dt.datetime | None = None) -> dt.date:
    return timezone.localtime(now or timezone.now(), ZoneInfo(settings.TRY_QUOTA_TIMEZONE)).date()


def seconds_until_next_quota_day(now: dt.datetime | None = None) -> int:
    """다음 체험 하루(``TRY_QUOTA_TIMEZONE`` 자정)가 시작되기까지 남은 초. 1 이상."""
    zone = ZoneInfo(settings.TRY_QUOTA_TIMEZONE)
    local = timezone.localtime(now or timezone.now(), zone)
    midnight = dt.datetime.combine(local.date() + dt.timedelta(days=1), dt.time.min, tzinfo=zone)
    return max(1, int((midnight - local).total_seconds()))


def hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def _ip_key(ip: str) -> str:
    return hmac.new(settings.SECRET_KEY.encode(), f"try-ip:{ip}".encode(), hashlib.sha256).hexdigest()


# ── IP당 하루 세션 수 ────────────────────────────────────────────────────────

def admit_ip(ip: str, *, now: dt.datetime | None = None) -> bool:
    """이 IP의 오늘 세션 수를 1 늘리고 True — 이미 한도면 늘리지 않고 False(한 문장, 동시성 안전)."""
    limit = settings.TRY_SESSIONS_PER_IP_PER_DAY
    if limit <= 0:
        return False
    with connection.cursor() as cur:
        cur.execute(
            f"""
            INSERT INTO {TryIpDay._meta.db_table} (ip_hash, day, count) VALUES (%s, %s, 1)
            ON CONFLICT (ip_hash, day) DO UPDATE SET count = {TryIpDay._meta.db_table}.count + 1
            WHERE {TryIpDay._meta.db_table}.count < %s
            RETURNING count
            """,
            [_ip_key(ip), quota_day(now), limit],
        )
        return cur.fetchone() is not None


def prune_ip_days(*, now: dt.datetime | None = None) -> int:
    """어제보다 오래된 IP 하루 행을 지운다(체험 테넌트 정리 때 같이)."""
    deleted, _ = TryIpDay.objects.filter(day__lt=quota_day(now) - dt.timedelta(days=1)).delete()
    return deleted


# ── 세션 만들기·찾기 ─────────────────────────────────────────────────────────

def start(template: str, ip: str, *, graph: JSON | None = None, now: dt.datetime | None = None) -> Started:
    """체험 테넌트(예제 사본)와 세션을 만든다. 모르는 예제는 IP 한도를 쓰지 않고 거부한다.

    ``graph``가 있으면 사본 초안을 그 그래프로 바꾼다(PUT draft와 같은 ``save_draft`` — 틀려도 저장하고 검증 결과를 돌려준다).
    같은 트랜잭션이라 중간에 실패하면 IP 하루 수도 테넌트도 남지 않는다."""
    from apps.flows.example_catalog import EXAMPLES
    from apps.tenants import try_tenant

    if template not in EXAMPLES:
        raise TryRefused("모르는 템플릿입니다.", code=UNKNOWN_TEMPLATE)
    raw = secrets.token_urlsafe(32)
    with transaction.atomic():
        if not admit_ip(ip, now=now):
            wait = seconds_until_next_quota_day(now)  # 하루 한도라 다음 하루가 시작될 때까지(#460)
            refused = TryRefused(
                f"오늘 이 네트워크에서 만들 수 있는 체험을 모두 만들었어요. {format_wait_approx(wait)} 뒤에 다시 시도해 주세요.",
                code=IP_LIMIT,
            )
            refused.retry_after = wait
            raise refused
        created = try_tenant.create_try_tenant(template, now=now)
        turns = settings.TRY_SESSION_TURNS
        Tenant.objects.filter(pk=created.tenant_id).update(trial_turns_remaining=turns)
        session = TrySession.objects.create(token_hash=hash_token(raw), tenant_id=created.tenant_id, flow_id=created.flow_id)
        draft = services.save_draft(created.tenant_id, created.flow_id, graph) if graph is not None else None
    return Started(raw, session, template, created.expires_at, turns, draft)


def resolve(raw: str | None, *, now: dt.datetime | None = None) -> TrySession:
    """쿠키 원문 → 살아 있는 세션. 없거나 틀리거나 만료면 ``TryRefused(try_no_session)``."""
    if raw:
        session = (
            TrySession.objects.select_related("tenant")
            .filter(token_hash=hash_token(raw), tenant__try_expires_at__gt=now or timezone.now())
            .first()
        )
        if session is not None:
            return session
    raise TryRefused("체험 세션이 없거나 만료됐어요. 템플릿에서 다시 시작하세요.", code=NO_SESSION)


# ── 전체 하루 비용 ───────────────────────────────────────────────────────────

BUDGET_CALL_TYPE = "try_turn"  # USAGE["RULES"] 의 try.daily_cost 가 세는 call_type
_ONE_MICRO_USD = Decimal("0.000001")


def budget_open(*, now: dt.datetime | None = None) -> bool:
    """오늘 체험 누적이 상한(``try.daily_cost``) 미만이면 True(이 턴을 들인다)."""
    with in_try_pool() as who:
        try:  # 가장 작은 금액 하나가 더 들어갈 자리가 있는가 = 누적 < 상한
            service.check(who, call_type=BUDGET_CALL_TYPE, amounts=Amounts(cost_usd=_ONE_MICRO_USD), at=now or timezone.now())
        except UsageLimitExceeded:
            return False
    return True


def record_turn_spend(trace: Sequence[Mapping[str, object]], *, now: dt.datetime | None = None) -> None:
    """한 턴의 판단 기록(``TestTurnResult.trace``)에 있는 LLM 호출을 체험 공용 문맥에 센다. 단가를 모르는 모델의
    호출은 ``PLATFORM_LLM_MODEL`` 로 센다(체험은 그 모델로만 돈다)."""
    with in_try_pool() as who:
        for entry in trace:
            calls = entry.get("calls")
            for call in calls if isinstance(calls, list) and calls else [entry]:
                usage = Usage(_int(call.get("input_tokens")), _int(call.get("output_tokens")))
                if usage.tokens:
                    model = canonical_model(str(call.get("model") or "")) or settings.PLATFORM_LLM_MODEL
                    service.record(who, call_type=BUDGET_CALL_TYPE, model=model, usage=usage, at=now or timezone.now())


def _int(value: object) -> int:
    return value if isinstance(value, int) else 0
