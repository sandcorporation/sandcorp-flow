"""scripts/ci/fail_fast.py — 「처음 실패」 요약(#694).

    python3 scripts/ci/test_fail_fast.py
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from fail_fast import Job, summary  # noqa: E402

SKIP = ("pr-check",)


def job(name: str, status: str = "completed", conclusion: str | None = "success", at: str | None = "2026-11-21T00:00:10Z") -> Job:
    return Job(name=name, status=status, conclusion=conclusion if status == "completed" else None, completed_at=at)


class Summary(unittest.TestCase):
    def test_first_line_is_the_earliest_failure_not_the_cancelled(self) -> None:
        jobs = [
            job("checks pytest-1", conclusion="cancelled", at="2026-11-21T00:00:05Z"),
            job("e2e web-2", conclusion="failure", at="2026-11-21T00:03:00Z"),
            job("agent-grader", conclusion="failure", at="2026-11-21T00:01:00Z"),
            job("celery", conclusion="cancelled", at="2026-11-21T00:01:20Z"),
            job("pr-check", conclusion="failure", at="2026-11-21T00:03:30Z"),
        ]
        lines = summary(jobs, SKIP)
        self.assertEqual(lines[0], "처음 실패: agent-grader (failure, 2026-11-21T00:01:00Z)")
        self.assertEqual(lines[1], "그 밖의 실패: e2e web-2")
        self.assertEqual(lines[2], "취소된 잡 2개(처음 실패로 멈춤): celery, checks pytest-1")

    def test_nothing_when_no_job_failed(self) -> None:
        self.assertEqual(summary([job("plan"), job("celery", conclusion="cancelled")], SKIP), [])


class CalledWorkflow(unittest.TestCase):
    def test_release_prefix_scopes_to_the_called_jobs(self) -> None:
        """release.yml 이 workflow_call 로 부르면 잡 이름에 「check / 」 머리가 붙는다 — 부른 쪽의 실패(alert)는 보지 않는다."""
        jobs = [job("alert", conclusion="failure"), job("check / plan"), job("check / pr-check", "queued")]
        self.assertEqual(summary(jobs, SKIP), [])
        jobs.append(job("check / backend", conclusion="failure"))
        self.assertTrue(summary(jobs, SKIP)[0].startswith("처음 실패: check / backend"))


if __name__ == "__main__":
    unittest.main()
