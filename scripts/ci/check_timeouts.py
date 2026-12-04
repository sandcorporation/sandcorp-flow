#!/usr/bin/env python3
"""워크플로의 잡마다 timeout-minutes 가 있고, PR 검사 잡은 한도 안인지 본다(E4). 한도는 잡당 4분, 예외는 EXCEPTIONS 에만 둔다(대표 결정).

    python3 scripts/ci/check_timeouts.py [워크플로 폴더]
"""
import re
import sys
from pathlib import Path

LIMIT = 4
# 대표가 정한 예외: (워크플로 파일, 잡 id) -> 분. 늘리려면 대표 결정이 먼저다.
EXCEPTIONS: dict[tuple[str, str], int] = {("pr-check.yml", "e2e"): 5}  # 대표 2026-12-04: 기법을 다 넣고도 4분을 넘으면 5분(실측 뒤 4분이면 비운다)


def jobs(text: str) -> dict[str, dict[str, str]]:
    """`jobs:` 아래 잡(들여쓰기 2)과 그 잡 바로 아래 키(들여쓰기 4)만 읽는다 — PyYAML 없이 돈다."""
    found: dict[str, dict[str, str]] = {}
    in_jobs, current = False, None
    for line in text.splitlines():
        if re.match(r"^jobs:\s*$", line):
            in_jobs = True
        elif in_jobs and re.match(r"^\S", line) and not line.startswith("#"):
            in_jobs = False
        elif in_jobs and (m := re.match(r"^  ([\w-]+):\s*$", line)):
            current = found.setdefault(m.group(1), {})
        elif in_jobs and current is not None and (m := re.match(r"^    ([\w-]+):\s*(.*?)\s*(#.*)?$", line)):
            current[m.group(1)] = m.group(2)
    return found


def problems(root: Path) -> list[str]:
    out = []
    for path in sorted(root.glob("*.yml")):
        for job_id, keys in jobs(path.read_text()).items():
            if "uses" in keys and "timeout-minutes" not in keys:
                continue  # 다른 워크플로를 부르는 잡: 한도는 부른 쪽 잡들이 가진다
            # 한도 4분은 PR 검사(pr-check.yml) 잡에만 건다 — 이미지 굽기·승격은 PR 검사가 아니다. 나머지는 값이 있는지만 본다.
            limit = EXCEPTIONS.get((path.name, job_id), LIMIT) if path.name == "pr-check.yml" else 10**6
            minutes = keys.get("timeout-minutes")
            if minutes is None:
                out.append(f"{path.name}: 잡 {job_id} 에 timeout-minutes 가 없다")
            elif not minutes.isdigit() or int(minutes) > limit:
                out.append(f"{path.name}: 잡 {job_id} timeout-minutes={minutes} 가 한도 {limit}분을 넘는다")
    return out


if __name__ == "__main__":
    found = problems(Path(sys.argv[1] if len(sys.argv) > 1 else ".github/workflows"))
    print("\n".join(found) if found else "✓ 모든 잡에 한도가 있다")
    sys.exit(1 if found else 0)
