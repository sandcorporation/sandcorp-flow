#!/usr/bin/env python3
"""PR 검사가 돌릴 백엔드 시험 고르기(#712). 규칙은 이 파일 한 곳이고 plan.sh 가 부른다.

    git diff --name-only <기준> <머리> | python3 scripts/ci/backend_select.py   # pytest 대상(backend 기준 경로)을 한 줄로
    python3 scripts/ci/backend_select.py --check                              # 앱 자리 시험의 배치 검사

- 앱 코드(apps/<앱>/)·앱 시험(tests/by_app/<앱>/)만 바뀌면: tests/shared + 바뀐 앱 + 그 앱을 import 하는 앱의 시험.
- core·마이그레이션·설정·conftest·공용 도우미·공용 시험·의존성·그 밖의 모든 것이 바뀌면: tests/ 전체.
- 화면(admin·widget·e2e)·문서는 backend 컨테이너에 들어가지 않으므로 고르기에 영향이 없다.
- 의존 표는 손으로 적지 않고 실행 때 코드의 `apps.<앱>` 참조(import·문자열)에서 뽑는다.
"""

import re
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[2] / "backend"
TESTS = BACKEND / "tests"
FULL = "tests/"
APP_REF = re.compile(r"\bapps\.(\w+)")
HELPER_IMPORT = re.compile(r"^\s*(?:from|import) (?:tests\.)?([\w.]+)", re.M)
TEST_DIR_REF = re.compile(r"\btests\.by_app\.(\w+)")
IGNORED = re.compile(r"^(admin|widget|e2e|docs|\.scratch)/|^[^/]+\.md$")


def apps() -> list[str]:
    return sorted(p.name for p in (BACKEND / "apps").iterdir() if (p / "__init__.py").exists())


def app_refs(path: Path, known: list[str]) -> set[str]:
    return set(APP_REF.findall(path.read_text(encoding="utf-8"))) & set(known)


def dependencies() -> dict[str, set[str]]:
    """앱 → 그 앱의 코드가 참조하는 앱(자신 포함). 마이그레이션은 뺀다(바뀌면 어차피 전체)."""
    known = apps()
    deps: dict[str, set[str]] = {}
    for app in known:
        deps[app] = {app}
        for f in (BACKEND / "apps" / app).rglob("*.py"):
            if "migrations" not in f.parts:
                deps[app] |= app_refs(f, known)
    return deps


def select(files: list[str]) -> str:
    known = apps()
    changed: set[str] = set()
    changed_test_dirs: set[str] = set()
    for f in files:
        if IGNORED.search(f):
            continue
        parts = f.split("/")
        if "migrations" in parts or len(parts) < 4 or parts[0] != "backend":
            return FULL
        if parts[1] == "apps" and parts[2] in known:
            changed.add(parts[2])
        elif parts[1:3] == ["tests", "by_app"] and parts[3] in known and len(parts) > 4:
            changed_test_dirs.add(parts[3])
        else:
            return FULL
    if "core" in changed | changed_test_dirs or not changed | changed_test_dirs:
        return FULL
    selected = changed | changed_test_dirs
    selected |= {app for app, used in dependencies().items() if used & changed}
    # 다른 앱 자리의 시험이 도우미로 불러 쓰는 시험 파일이 바뀌면 그 자리도 돈다.
    for f in (TESTS / "by_app").rglob("*.py"):
        if set(TEST_DIR_REF.findall(f.read_text(encoding="utf-8"))) & changed_test_dirs:
            selected.add(f.relative_to(TESTS / "by_app").parts[0])
    dirs = [f"tests/by_app/{app}" for app in sorted(selected) if (TESTS / "by_app" / app).is_dir()]
    return " ".join(["tests/shared", *dirs])


def test_refs(path: Path, known: list[str], seen: set[Path]) -> set[str]:
    """시험 파일과, 그것이 불러오는 시험 도우미·시험 파일(conftest 제외)이 참조하는 앱."""
    seen.add(path)
    refs = app_refs(path, known)
    for module in HELPER_IMPORT.findall(path.read_text(encoding="utf-8")):
        helper = TESTS / (module.replace(".", "/") + ".py")
        if helper.is_file() and helper.name != "conftest.py" and helper not in seen:
            refs |= test_refs(helper, known, seen)
    return refs


def check() -> int:
    """앱 자리의 시험은 그 앱이 참조하는 앱만 본다 — 아니면 고르기가 그 시험을 놓치므로 tests/shared/ 가 자리다."""
    known = apps()
    deps = dependencies()
    bad = [f"{p.relative_to(BACKEND)}: 앱 자리 밖의 시험" for p in TESTS.glob("test_*.py")]
    for f in sorted((TESTS / "by_app").rglob("test_*.py")):
        app = f.relative_to(TESTS / "by_app").parts[0]
        extra = test_refs(f, known, set()) - deps.get(app, set())
        if extra:
            bad.append(f"{f.relative_to(BACKEND)}: {app} 가 참조하지 않는 앱 {sorted(extra)} 을 본다 → tests/shared/")
    print("\n".join(bad), file=sys.stderr)
    return 1 if bad else 0


if __name__ == "__main__":
    if sys.argv[1:] == ["--check"]:
        sys.exit(check())
    print(select([line.strip() for line in sys.stdin if line.strip()]))
