"""``get_or_create``·``update_or_create`` 의 조회 키마다 DB 유일 보장이 있어야 한다(#416).

Django 의 get_or_create 는 「조회 → 없으면 만들기」라, 유일 제약이 없으면 동시 요청 둘이 둘 다 만들고 그 뒤 조회가
``MultipleObjectsReturned`` 로 깨진다. 제약이 있으면 둘째 INSERT 의 IntegrityError 를 받아 다시 조회한다.
그래서 backend/apps 의 모든 호출에서 조회 키(defaults 제외)가 pk·unique 칸·unique_together·UniqueConstraint
하나를 덮는지 소스로 검사한다. 조건부 제약은 조건의 칸도 조회 키에 있어야 덮는다고 본다.
"""
import ast
from pathlib import Path

from django.apps import apps as django_apps
from django.db import models

APPS_DIR = Path(__file__).resolve().parent.parent / "apps"
METHODS = {"get_or_create", "aget_or_create", "update_or_create", "aupdate_or_create"}
NOT_LOOKUP = {"defaults", "create_defaults"}


def _calls():
    for path in sorted(APPS_DIR.rglob("*.py")):
        if "migrations" in path.parts:
            continue
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in METHODS:
                receiver = node.func.value
                while isinstance(receiver, (ast.Attribute, ast.Call)):
                    receiver = receiver.func if isinstance(receiver, ast.Call) else receiver.value
                where = f"{path.relative_to(APPS_DIR.parent)}:{node.lineno}"
                yield where, getattr(receiver, "id", None), node.keywords


def _model(name):
    found = [m for m in django_apps.get_models() if m.__name__ == name and m.__module__.startswith("apps.")]
    assert len(found) == 1, f"모델 {name} 을(를) 하나로 찾지 못했다: {found}"
    return found[0]


def _names(model, keys):
    return {model._meta.get_field(k.split("__")[0]).name for k in keys}


def _condition_keys(q):
    for child in q.children:
        if isinstance(child, tuple):
            yield child[0]
        else:
            yield from _condition_keys(child)


def _unique_keys(model):
    opts = model._meta
    for field in opts.concrete_fields:
        if field.unique:  # pk·unique=True·OneToOne
            yield {field.name}, set()
    for together in opts.unique_together:
        yield _names(model, together), set()
    for c in opts.constraints:
        if isinstance(c, models.UniqueConstraint) and c.fields:
            cond = _names(model, _condition_keys(c.condition)) if c.condition is not None else set()
            yield _names(model, c.fields), cond


def test_every_get_or_create_lookup_is_backed_by_a_unique_key() -> None:
    seen, bad = 0, []
    for where, model_name, keywords in _calls():
        seen += 1
        if model_name is None or any(k.arg is None for k in keywords):
            bad.append(f"{where}: 모델이나 조회 키를 소스에서 읽을 수 없다(**kwargs 등)")
            continue
        model = _model(model_name)
        lookup = _names(model, [k.arg for k in keywords if k.arg not in NOT_LOOKUP])
        if not any(fields | cond <= lookup for fields, cond in _unique_keys(model)):
            bad.append(f"{where}: {model_name}{sorted(lookup)} 를 덮는 유일 제약이 없다")
    assert seen >= 10  # 검사가 호출을 실제로 찾고 있는지
    assert not bad, "\n".join(bad)
