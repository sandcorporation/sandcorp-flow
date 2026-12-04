#!/usr/bin/env python3
"""가장 느린 시험 N개를 마크다운 표로 낸다(E3·D8): junit xml(백엔드) 또는 Playwright json 리포트(e2e).

    python3 scripts/ci/slowest.py <파일> [N] >> "$GITHUB_STEP_SUMMARY"
"""
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


def junit(path: Path) -> list[tuple[float, str]]:
    return [(float(c.get("time", 0)), f"{c.get('classname', '')}::{c.get('name', '')}") for c in ET.parse(path).iter("testcase")]


def playwright(path: Path) -> list[tuple[float, str]]:
    rows = []

    def walk(suite, title=""):
        for spec in suite.get("specs", []):
            for t in spec.get("tests", []):
                rows.append((sum(r.get("duration", 0) for r in t.get("results", [])) / 1000, f"{suite.get('file', '')} › {spec['title']}"))
        for child in suite.get("suites", []):
            walk(child)

    for suite in json.loads(path.read_text()).get("suites", []):
        walk(suite)
    return rows


def main(argv: list[str]) -> int:
    path = Path(argv[1])
    if not path.exists():
        print(f"시험 시간 기록이 없다: {path}")
        return 0
    top = int(argv[2]) if len(argv) > 2 else 10
    rows = sorted(junit(path) if path.suffix == ".xml" else playwright(path), reverse=True)
    print(f"### 느린 시험 상위 {top} (전체 {len(rows)}건, 합 {sum(t for t, _ in rows):.0f}초)\n\n| 초 | 시험 |\n|---|---|")
    for secs, name in rows[:top]:
        print(f"| {secs:.2f} | {name.replace('|', '/')} |")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
