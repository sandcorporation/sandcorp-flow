#!/usr/bin/env python3
# 판: 82a02d7
"""워크플로·시험 설정에서 시험 쪼개기(matrix 샤드·동적 matrix·pytest xdist·--shard)를 막는다.

    python3 split-lint.py [저장소 루트 | 워크플로 파일]...     # 기본: 현재 폴더

저장소 루트를 주면 `.github/workflows/*.yml`(·`.yaml`)과 `pyproject.toml`·`pytest.ini`·`setup.cfg`·`tox.ini`·
`requirements*.txt`·`package.json`(scripts)을 본다. 숨김 폴더·`node_modules`·`vendor`·`venv`는 건너뛴다.
package.json 의 예외는 윗줄의 `"//": "# allow-split: <까닭>"`.
예외: 걸린 줄이나 바로 윗줄에 `# allow-split: <까닭>`. 까닭이 비면 실패.
종료 코드: 0 통과 · 1 걸림 · 2 볼 워크플로가 없음.
"""
import json
import os
import re
import sys
from pathlib import Path

RULE = "시험 쪼개기 금지(잡 3분 한도는 시험을 줄여 맞춘다)"

AXIS = re.compile(r"^(?:.*shard.*|(?:split|chunk|group|part)(?:s|[-_]?(?:index|total|id|num|number|count))?)$", re.I)
SHARD_FLAG = re.compile(r"(?<![\w-])--shard(?![\w-])")
NUMPROCESSES = re.compile(r"(?<![\w-])--numprocesses(?![\w-])")
LOAD_XDIST = re.compile(r"(?<![\w-])-p\s*=?\s*['\"]?xdist(?![\w-])")
XDIST_PACKAGE = re.compile(r"(?<![\w])pytest[-_]xdist(?![\w])", re.I)
PYTEST = re.compile(r"(?<![\w-])(?:pytest|py\.test|PYTEST_ADDOPTS)(?![\w-])")
DASH_N = re.compile(r"(?<![\w-])-n(?:\s*=?\s*(?:\d+|auto|logical)(?![\w])|\s*=?\s*['\"]?\$)")
ALLOW = re.compile(r"#\s*allow-split\s*:(.*)$")
KEY = re.compile(r"""^(\s*(?:-\s+)?)(['"]?)([\w.-]+)\2\s*:(?:\s+(.*))?$""")
ADDOPTS = re.compile(r"""^\s*['"]?addopts['"]?\s*=(.*)$""")
FROM_JSON = re.compile(r"\bfromJSON\s*\(", re.I)
TEST_JOB = re.compile(r"pytest|playwright|vitest|jest|e2e|test|\bchecks?\b|시험", re.I)
CONFIGS = ("pyproject.toml", "pytest.ini", "setup.cfg", "tox.ini")
SKIP_DIRS = {"node_modules", "vendor", "venv", "__pycache__"}
FOLDED = re.compile(r"^\s*(?:-\s+)?[\w.-]+\s*:\s*>[-+\d]*\s*$")


def strip_comment(line):
    """따옴표 밖에서 줄 처음이나 공백 뒤의 `#`부터 지운다."""
    quote = None
    for i, ch in enumerate(line):
        if quote:
            if ch == quote:
                quote = None
        elif ch in "'\"" and (i == 0 or line[i - 1] in " \t=:[{,("):
            quote = ch
        elif ch == "#" and (i == 0 or line[i - 1] in " \t"):
            return line[:i]
    return line


def indent_of(line):
    return len(line) - len(line.lstrip(" "))


def commands(code):
    """이어지는 줄(끝의 `\\`, `>` 블록)을 한 명령으로 묶는다. [(줄 번호, 글), ...]의 목록."""
    i = 0
    while i < len(code):
        if FOLDED.match(code[i]):
            base = indent_of(code[i])
            block = []
            j = i + 1
            while j < len(code) and (not code[j].strip() or indent_of(code[j]) > base):
                if code[j].strip():
                    block.append((j + 1, code[j]))
                j += 1
            if block:
                yield block
            i = j
            continue
        group = [(i + 1, code[i])]
        while group[-1][1].rstrip().endswith("\\") and i + 1 < len(code):
            i += 1
            group.append((i + 1, code[i]))
        yield [(n, text.rstrip().rstrip("\\")) for n, text in group]
        i += 1


def command_hits(code):
    for group in commands(code):
        text = ""
        starts = []
        for number, line in group:
            starts.append((len(text), number))
            text += line + " "

        def line_at(offset):
            return [n for start, n in starts if start <= offset][-1]

        for pattern, kind in (
            (SHARD_FLAG, "--shard"),
            (NUMPROCESSES, "--numprocesses"),
            (LOAD_XDIST, "-p xdist"),
            (XDIST_PACKAGE, "pytest-xdist"),
        ):
            for match in pattern.finditer(text):
                yield line_at(match.start()), group[0][0], kind
        # `-n`은 같은 셸 명령에 pytest 가 있을 때만 본다(`head -n 5` 등은 지나간다).
        offset = 0
        for part in re.split(r"(&&|\|\||[;|])", text):
            runner = PYTEST.search(part)
            if runner:
                for match in DASH_N.finditer(part, runner.end()):
                    yield line_at(offset + match.start()), group[0][0], "pytest -n"
            offset += len(part)


def matrix_hits(code):
    for i, line in enumerate(code):
        found = KEY.match(line)
        if not found or found.group(3) != "matrix":
            continue
        base = len(found.group(1))
        value = (found.group(4) or "").strip()
        if value.startswith("{"):
            for key in re.findall(r"""[{,]\s*['"]?([\w.-]+)['"]?\s*:""", value):
                if AXIS.match(key):
                    yield i + 1, i + 1, f"matrix 축 {key}"
            continue
        child = None  # 축 이름의 들여쓰기
        section = None
        for j in range(i + 1, len(code)):
            if not code[j].strip():
                continue
            depth = indent_of(code[j])
            if depth <= base:
                break
            child = depth if child is None else child
            entry = KEY.match(code[j])
            if depth == child and entry:
                section = entry.group(3)
            keys = []
            if depth == child and entry and section not in ("include", "exclude"):
                keys = [section]
            elif section == "include":
                # include 항목의 키(`- shard: 1`, `- {shard: 1}`)도 축이다.
                if entry and section != entry.group(3):
                    keys = [entry.group(3)]
                keys += re.findall(r"""[{,]\s*['"]?([\w.-]+)['"]?\s*:""", code[j])
            for key in keys:
                if AXIS.match(key):
                    yield j + 1, j + 1, f"matrix 축 {key}"


def test_job(code, index):
    """`index` 줄이 든 잡이 시험 잡인가. `jobs:` 밖이면 파일 전체를 본다."""
    start, end = 0, len(code)
    jobs = next((i for i, line in enumerate(code) if re.match(r"jobs\s*:", line)), None)
    if jobs is not None and jobs < index:
        depth = next((indent_of(line) for line in code[jobs + 1:] if line.strip()), 0)
        heads = [i for i in range(jobs + 1, len(code)) if code[i].strip() and indent_of(code[i]) <= depth]
        start = max([i for i in heads if i <= index], default=0)
        end = min([i for i in heads if i > index], default=len(code))
    # 다른 잡을 가리키는 줄(needs: test)은 이 잡이 시험이라는 뜻이 아니다.
    return any(
        TEST_JOB.search(line) for line in code[start:end]
        if not re.match(r"\s*(?:needs|if)\s*:", line)
    )


def dynamic_matrix_hits(code):
    for i, line in enumerate(code):
        found = KEY.match(line)
        if not found or found.group(3) != "matrix":
            continue
        base = len(found.group(1))
        end = i + 1
        while end < len(code) and (not code[end].strip() or indent_of(code[end]) > base):
            end += 1
        for j in range(i, end):
            if FROM_JSON.search(code[j]) and test_job(code, i):
                yield j + 1, j + 1, "동적 matrix(fromJSON)"


def addopts_hits(code):
    """TOML 배열·여러 줄 문자열과 ini 이어 쓰기까지 addopts 값 전체를 본다."""
    for i, line in enumerate(code):
        found = ADDOPTS.match(line)
        if not found:
            continue
        values = [(i + 1, found.group(1))]
        text = found.group(1)
        for j in range(i + 1, len(code)):
            open_value = (
                text.count("[") > text.count("]")
                or text.count('"""') % 2
                or text.count("'''") % 2
            )
            continued = code[j].strip() and indent_of(code[j]) > indent_of(line)
            if not (open_value or continued):
                break
            values.append((j + 1, code[j]))
            text += "\n" + code[j]
        for number, value in values:
            # `["-n", "auto"]` → `-n auto`
            flat = re.sub(r"""["',\[\]]+""", " ", value)
            flat = re.sub(r"\s+", " ", flat).strip()
            following = ""
            if flat.endswith("-n") and number < len(code):
                following = " " + re.sub(r"""["',\s]+""", " ", code[number]).strip()
            if DASH_N.search(flat + following):
                yield number, i + 1, "addopts -n"
            for pattern, kind in ((NUMPROCESSES, "--numprocesses"), (LOAD_XDIST, "-p xdist")):
                if pattern.search(flat + following):
                    yield number, i + 1, kind


def config_hits(code):
    yield from addopts_hits(code)
    for i, line in enumerate(code):
        if XDIST_PACKAGE.search(line):
            yield i + 1, i + 1, "pytest-xdist"
    # tox.ini 의 commands 처럼 설정에 적은 pytest 명령.
    yield from command_hits([line if not ADDOPTS.match(line) else "" for line in code])


def package_hits(text):
    try:
        scripts = json.loads(text).get("scripts", {})
    except (ValueError, AttributeError):
        yield 1, 1, "package.json 을 읽지 못했다"
        return
    lines = text.splitlines()
    for name, command in scripts.items():
        if isinstance(command, str) and SHARD_FLAG.search(command):
            key = re.compile(re.escape(json.dumps(name, ensure_ascii=False)) + r"\s*:")
            number = next(
                (n for n, line in enumerate(lines, 1) if key.search(line) and "--shard" in line), 1
            )
            yield number, number, "--shard"


def lint(text, name="workflow.yml"):
    """[(줄 번호, 메시지)]."""
    raw = text.splitlines()
    code = [strip_comment(line) for line in raw]
    if name == "package.json":
        hits = [*package_hits(text)]
        raw = [re.sub(r"""["']\s*,?\s*$""", "", line) for line in raw]
    elif name in CONFIGS or name.endswith(".txt"):
        code = ["" if line.lstrip().startswith(";") else line for line in code]
        hits = [*config_hits(code)]
    else:
        hits = [*matrix_hits(code), *dynamic_matrix_hits(code), *command_hits(code)]
    problems = {}
    for number, first, kind in hits:
        # 이어지는 명령 안에는 주석을 못 넣으므로 명령 첫 줄의 윗줄도 받는다.
        reasons = [
            found.group(1).strip()
            for n in (number, number - 1, first - 1)
            if n >= 1 and (found := ALLOW.search(raw[n - 1]))
        ]
        if any(reasons):
            continue
        note = " — allow-split 까닭이 비었다" if reasons else ""
        problems.setdefault(number, f"{RULE}: {kind}{note}")
    return sorted(problems.items())


def workflow_files(target):
    folder = target / ".github" / "workflows"
    return sorted([*folder.glob("*.yml"), *folder.glob("*.yaml")])


def config_files(root):
    found = []
    for folder, dirs, names in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS and not d.startswith(".")]
        found += [
            Path(folder) / n for n in names
            if n in CONFIGS or n == "package.json" or re.fullmatch(r"requirements.*\.txt", n)
        ]
    return sorted(found)


def main(argv):
    failed = False
    for arg in argv or ["."]:
        target = Path(arg)
        files = [target] if target.is_file() else workflow_files(target)
        if not files:
            print(f"{arg}: 볼 워크플로가 없다", file=sys.stderr)
            return 2
        if not target.is_file():
            files += config_files(target)
        for path in files:
            for number, message in lint(path.read_text(encoding="utf-8"), path.name):
                print(f"{path}:{number}: {message}")
                failed = True
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
