"""「조회 → 없으면 만들기」의 조회 키마다 DB 유일 보장이 있어야 한다(#416, #461).

유일 제약이 없으면 동시 요청 둘이 둘 다 만들고 그 뒤 조회가 ``MultipleObjectsReturned`` 로 깨진다. 제약이 있으면 둘째
INSERT 의 IntegrityError 를 받아 다시 조회한다. backend/apps 의 소스를 두 가지로 검사한다.

1. ``get_or_create``·``update_or_create`` 호출 — 조회 키(defaults 제외)가 pk·unique 칸·unique_together·UniqueConstraint
   하나를 덮는지.
2. 손으로 쓴 「조회 → 없으면 만들기」 — 한 함수 안에서 ``Model.objects…filter/get/first/exists`` 뒤에 같은 모델의
   ``create`` 가 오면 그 조회 키가 같은 기준으로 덮이는지. 잠금 등 다른 장치로 막은 곳은 ``LOCKED`` 에 이유와 함께 적는다
   (이유를 지우거나 조회가 사라지면 이 시험이 알려 준다).

조건부 제약(``condition=Q(...)``)은 조건 칸 이름이 조회 키에 있는 것만으로는 덮지 않는다 — 조건의 **값**
(``ended_at=None``·``is_test=False``·``status="pending"``)이 조회 키에도 같은 값으로 있어야 한다.
"""
import ast
from dataclasses import dataclass
from pathlib import Path

import pytest
from django.apps import apps as django_apps
from django.db import models
from django.db.models import Q

APPS_DIR = Path(__file__).resolve().parents[2] / "apps"
OR_CREATE = {"get_or_create", "aget_or_create", "update_or_create", "aupdate_or_create"}
NOT_LOOKUP = {"defaults", "create_defaults"}
LOOKUPS = {"get", "first", "last", "exists", "aget", "afirst", "aexists"}  # 조회를 끝내는 호출(filter 만으로는 조회가 아니다)
CREATES = {"create", "acreate", "create_with_key", "bulk_create"}
KEY_ARGS = {"filter", "get", "aget"}  # 조회 키(양의 조건)를 싣는 호출

# 손으로 쓴 조회 → 만들기 중, 유일 제약 말고 다른 장치(잠금)로 막은 곳. "파일::함수" → 이유
LOCKED = {
    "apps/flows/defaults.py::ensure_default_flow": "테넌트 행을 select_for_update 로 잠근 트랜잭션 안에서 조회·생성",
    "apps/flows/services.py::save_version": "흐름 행을 select_for_update 로 잠근 뒤 번호를 정하고, (flow, number) 유일 제약이 한 번 더 막는다",
    "apps/tenants/try_tenant.py::ensure_library": "조회 전에 pg_advisory_xact_lock 으로 직렬화(조회 대상이 아직 없을 때는 행 잠금이 못 막는다)",
}

LITERAL = "literal"
OTHER = "other"


@dataclass(frozen=True)
class Value:
    kind: str
    value: object = None


def _value(node: ast.expr) -> Value:
    return Value(LITERAL, node.value) if isinstance(node, ast.Constant) else Value(OTHER)


def _model(name, aliases=()):
    """flow 모델은 이름으로, 설치된 패키지의 모델을 별칭으로 들여온 것은 그 import 로 찾는다."""
    module, name = dict(aliases).get(name, ("apps", name))
    found = [m for m in django_apps.get_models() if m.__name__ == name and f"{m.__module__}.".startswith(f"{module}.")]
    assert len(found) == 1, f"모델 {name} 을(를) 하나로 찾지 못했다: {found}"
    return found[0]


def _names(model, keys):
    return {model._meta.get_field(k.split("__")[0]).name for k in keys}


def _conditions(q):
    """``Q`` 안의 (조회식, 값) 쌍. 부정·OR 같이 읽기 어려운 조건은 ``None`` 으로 표시해 덮이지 않게 한다."""
    if q.negated or q.connector != Q.AND:
        yield None
        return
    for child in q.children:
        if isinstance(child, tuple):
            yield child
        else:
            yield from _conditions(child)


def _unique_keys(model):
    """(칸 이름 집합, 조건 쌍 목록) 들 — 조건이 없으면 빈 목록."""
    opts = model._meta
    for field in opts.concrete_fields:
        if field.unique:  # pk·unique=True·OneToOne
            yield {field.name}, []
    for together in opts.unique_together:
        yield _names(model, together), []
    for c in opts.constraints:
        if isinstance(c, models.UniqueConstraint) and c.fields:
            yield _names(model, c.fields), (list(_conditions(c.condition)) if c.condition is not None else [])


def _satisfies(condition, lookup: dict[str, Value]) -> bool:
    if condition is None:
        return False
    key, want = condition
    if key.endswith("__isnull"):
        base = key[: -len("__isnull")]
        if want is True:
            return lookup.get(base) == Value(LITERAL, None) or lookup.get(key) == Value(LITERAL, True)
        return lookup.get(key) == Value(LITERAL, False) or (
            lookup.get(base, Value(LITERAL, None)).kind == LITERAL and lookup.get(base, Value(LITERAL, None)).value is not None
        )
    return lookup.get(key) == Value(LITERAL, want)


def _covered(model, lookup: dict[str, Value]) -> bool:
    names = _names(model, lookup)
    for fields, conditions in _unique_keys(model):
        cond_fields = _names(model, [c[0] for c in conditions if c is not None])
        if fields | cond_fields <= names and all(_satisfies(c, lookup) for c in conditions):
            return True
    return False


def _chain(node: ast.Call):
    """``Model.objects.a(..).b(..)`` 호출 사슬 → (루트 이름, [(메서드, 호출)…] 바깥부터). 루트가 이름이 아니면 (None, …)."""
    calls = []
    cur: ast.expr = node
    while isinstance(cur, (ast.Attribute, ast.Call)):
        if isinstance(cur, ast.Call) and isinstance(cur.func, ast.Attribute):
            calls.append((cur.func.attr, cur))
            cur = cur.func.value
        elif isinstance(cur, ast.Attribute):
            calls.append((cur.attr, None))
            cur = cur.value
        else:
            break
    return (cur.id if isinstance(cur, ast.Name) else None), calls


def _lookup_of(calls) -> dict[str, Value]:
    lookup: dict[str, Value] = {}
    for method, call in calls:
        if call is None:
            continue
        if method in KEY_ARGS:
            for k in call.keywords:
                if k.arg is not None:
                    lookup[k.arg] = _value(k.value)
        elif method == "for_tenant":  # 매니저가 ``tenant`` 조건을 건다
            lookup["tenant"] = Value(OTHER)
    return lookup


@dataclass(frozen=True)
class Finding:
    where: str
    model: str
    message: str


def scan_source(label: str, source: str) -> list[Finding]:
    """한 소스 파일의 위반 목록."""
    findings: list[Finding] = []
    tree = ast.parse(source)
    aliases = {
        a.asname: (node.module, a.name)
        for node in ast.walk(tree)
        if isinstance(node, ast.ImportFrom) and node.level == 0 and node.module and not node.module.startswith("apps.")
        for a in node.names
        if a.asname
    }

    # 1. get_or_create·update_or_create
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in OR_CREATE:
            root, calls = _chain(node)
            where = f"{label}:{node.lineno}"
            if root is None or any(k.arg is None for k in node.keywords):
                findings.append(Finding(where, "?", "모델이나 조회 키를 소스에서 읽을 수 없다(**kwargs 등)"))
                continue
            lookup = {k.arg: _value(k.value) for k in node.keywords if k.arg not in NOT_LOOKUP}
            if not _covered(_model(root, aliases), lookup):
                findings.append(Finding(where, root, f"{root}{sorted(lookup)} 를 덮는 유일 제약이 없다(조건부 제약은 값까지)"))

    # 2. 손으로 쓴 조회 → 만들기(한 함수 안에서 같은 모델, 조회가 앞)
    for fn in ast.walk(tree):
        if not isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        looks, creates = [], []
        for node in ast.walk(fn):
            if not (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute)):
                continue
            root, calls = _chain(node)
            if root is None or not root[:1].isupper() or "objects" not in {m for m, _ in calls}:
                continue
            if node.func.attr in LOOKUPS:
                looks.append((node.lineno, root, _lookup_of(calls)))
            elif node.func.attr in CREATES:
                creates.append((node.lineno, root))
        for look_line, model_name, lookup in looks:
            if any(model == model_name and line > look_line for line, model in creates):
                where = f"{label}::{fn.name}"
                if not _covered(_model(model_name, aliases), lookup):
                    findings.append(Finding(where, model_name, f"조회 {model_name}{sorted(lookup)} 뒤 create — 덮는 유일 제약이 없다"))
    return list(dict.fromkeys(findings))  # 같은 자리를 두 번 세지 않는다


def _all_findings() -> list[Finding]:
    found: list[Finding] = []
    for path in sorted(APPS_DIR.rglob("*.py")):
        if "migrations" in path.parts:
            continue
        label = path.relative_to(APPS_DIR.parent).as_posix()
        found += scan_source(label, path.read_text(encoding="utf-8"))
    return found


def test_every_lookup_then_create_is_backed_by_a_unique_key_or_a_stated_lock() -> None:
    findings = _all_findings()
    unexplained = [f for f in findings if f.where not in LOCKED]
    assert not unexplained, "\n".join(f"{f.where}: {f.message}" for f in unexplained)


def test_locked_allowlist_has_no_stale_entries() -> None:
    flagged = {f.where for f in _all_findings()}
    stale = sorted(set(LOCKED) - flagged)
    assert not stale, f"더는 걸리지 않는 LOCKED 항목(지워도 된다): {stale}"
    assert all(len(reason) > 10 for reason in LOCKED.values())


def test_the_scan_finds_real_calls() -> None:
    sources = [p.read_text(encoding="utf-8") for p in APPS_DIR.rglob("*.py") if "migrations" not in p.parts]
    assert sum(src.count("get_or_create(") + src.count("update_or_create(") for src in sources) >= 10


# ── 검사기 자체: 일부러 틀린 소스는 잡고, 맞는 소스는 통과시킨다 ─────────────────


def _scan(body: str) -> list[Finding]:
    return scan_source("snippet.py", body)


def test_catches_hand_written_lookup_then_create_without_unique_key() -> None:
    bad = _scan(
        "def f(t):\n"
        "    found = ChatMessage.objects.filter(content='x').first()\n"
        "    if found is None:\n"
        "        ChatMessage.objects.create(content='x')\n"
    )
    assert [f.where for f in bad] == ["snippet.py::f"]


def test_passes_hand_written_lookup_on_a_unique_key() -> None:
    ok = _scan(
        "def f(slug):\n"
        "    found = Tenant.objects.filter(slug=slug).first()\n"
        "    if found is None:\n"
        "        Tenant.objects.create(slug=slug)\n"
    )
    assert ok == []


def test_conditional_constraint_needs_the_condition_value_not_just_the_name() -> None:
    # ChatSession 의 유일 제약은 ended_at IS NULL AND is_test = false 인 행에만 걸린다.
    covered = "ChatSession.objects.get_or_create(tenant_id=t, visitor_id=v, flow=f, ended_at=None, is_test=False)\n"
    wrong_value = "ChatSession.objects.get_or_create(tenant_id=t, visitor_id=v, flow=f, ended_at=None, is_test=True)\n"
    unknown_value = "ChatSession.objects.get_or_create(tenant_id=t, visitor_id=v, flow=f, ended_at=None, is_test=flag)\n"
    name_only = "ChatSession.objects.get_or_create(tenant_id=t, visitor_id=v, flow=f, ended_at=when, is_test=False)\n"

    assert _scan(covered) == []
    assert len(_scan(wrong_value)) == 1
    assert len(_scan(unknown_value)) == 1
    assert len(_scan(name_only)) == 1


def test_aliased_model_from_an_installed_package_is_checked_by_its_own_keys() -> None:
    # 키트 모델은 flow 모델과 이름이 같아 별칭으로 들여온다(#714). slug 는 유일, name 은 아니다.
    imported = "from sandcorp_kit.core.models import Tenant as KitTenant\n"

    assert _scan(imported + "KitTenant.objects.get_or_create(slug=s)\n") == []
    assert len(_scan(imported + "KitTenant.objects.get_or_create(name=s)\n")) == 1


def test_isnull_form_of_the_condition_also_counts() -> None:
    ok = "ChatSession.objects.get_or_create(tenant_id=t, visitor_id=v, flow=f, ended_at__isnull=True, is_test=False)\n"
    assert _scan(ok) == []


@pytest.mark.parametrize("lookup", ["status='pending'", "status=other"])
def test_status_condition_value_is_compared(lookup: str) -> None:
    findings = _scan(f"DeployRequest.objects.get_or_create(flow=f, {lookup})\n")
    assert (len(findings) == 0) == (lookup == "status='pending'")
