"""scripts/ci/check_timeouts.py · slowest.py 시험.

    python3 scripts/ci/test_ci_tools.py
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import check_test_clock  # noqa: E402
import check_timeouts  # noqa: E402
import slowest  # noqa: E402

WORKFLOW = """name: x
on: push
jobs:
  fast:
    runs-on: ubuntu-latest
    timeout-minutes: 4
    steps:
      - run: echo
  open:
    runs-on: ubuntu-latest
    steps:
      - run: echo
  slow:
    runs-on: ubuntu-latest
    timeout-minutes: 11  # 주석
    steps:
      - run: echo
"""


class Timeouts(unittest.TestCase):
    def test_missing_and_over_limit_are_reported(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "pr-check.yml").write_text(WORKFLOW)
            found = check_timeouts.problems(Path(d))
        self.assertEqual(len(found), 2)
        self.assertTrue(any("open" in f and "없다" in f for f in found))
        self.assertTrue(any("slow" in f and "11" in f for f in found))

    def test_other_workflows_only_need_a_value(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "image.yml").write_text(WORKFLOW)
            found = check_timeouts.problems(Path(d))
        self.assertEqual(len(found), 1)
        self.assertIn("open", found[0])


class TestClock(unittest.TestCase):
    def test_calls_are_counted_and_noqa_with_reason_is_skipped(self) -> None:
        text = "\n".join([
            "a = timezone.now()",
            "b = datetime.now(tz)",
            "c = date.today()",
            "d = time.time()  # noqa: TID251 - 마감은 실제 벽시계로 본다",
            "e = time.time()  # noqa: TID251",
            "f = clock.now()",
        ])
        self.assertEqual(check_test_clock.count_text(text), 4)

    def test_baseline_matches_the_tree(self) -> None:
        base = json.loads(check_test_clock.BASELINE.read_text())
        for path, n in check_test_clock.counts().items():
            self.assertLessEqual(n, base.get(path, 0), path)


class Slowest(unittest.TestCase):
    def test_playwright_report_is_ranked(self) -> None:
        report = {"suites": [{"file": "a.spec.js", "specs": [{"title": "느림", "tests": [{"results": [{"duration": 2500}]}]},
                                                             {"title": "빠름", "tests": [{"results": [{"duration": 100}]}]}]}]}
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "r.json"
            path.write_text(json.dumps(report))
            rows = sorted(slowest.playwright(path), reverse=True)
        self.assertEqual(rows[0], (2.5, "a.spec.js › 느림"))

    def test_junit_report_is_read(self) -> None:
        xml = '<testsuites><testsuite><testcase classname="t.a" name="n1" time="1.5"/><testcase classname="t.a" name="n2" time="0.1"/></testsuite></testsuites>'
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "j.xml"
            path.write_text(xml)
            self.assertEqual(max(slowest.junit(path)), (1.5, "t.a::n1"))


if __name__ == "__main__":
    unittest.main()
