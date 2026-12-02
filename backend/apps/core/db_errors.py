"""DB 제약 위반을 이름으로 가려 읽는 도우미 — 「모든 IntegrityError 를 한 가지 뜻으로」 답하지 않기 위해(#459)."""
from django.db import IntegrityError


def violated_constraint(exc: IntegrityError) -> str:
    """위반한 제약 이름(Postgres ``diag.constraint_name``). 알 수 없으면 빈 문자열."""
    diag = getattr(exc.__cause__, "diag", None)
    return getattr(diag, "constraint_name", None) or ""
