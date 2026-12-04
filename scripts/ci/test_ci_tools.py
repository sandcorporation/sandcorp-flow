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
    timeout-minutes: 9  # 주석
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
        self.assertTrue(any("slow" in f and "9" in f for f in found))

    def test_other_workflows_only_need_a_value(self) -> None:
        with tempfile.TemporaryDirectory() as d:
            (Path(d) / "image.yml").write_text(WORKFLOW)
            found = check_timeouts.problems(Path(d))
        self.assertEqual(len(found), 1)
        self.assertIn("open", found[0])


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
