#!/usr/bin/env bash
# 공개 저장소에 둘 수 없는 이름·값(내부 CI 저장소, 다른 사내 저장소와 그 내부 파일 경로, 자격 ID, 운영 포트·기계 사양, 대표 계정 식별자)이
# 추적 파일 어디에도(호스트·기계 이름 포함) 남지 않았는지 git grep 으로 본다(#524, #514 의 남은 것). 있으면 파일:줄만 알리고 실패한다(낱말은 로그에 다시 찍지 않는다).
#
# 낱말 목록은 이 파일에도 통째로 두지 않는다 — 조각으로 쪼개 이어 붙인다(#515 방식). 목록이 바뀌면 여기만 고친다.
# 정말 남겨야 하는 곳이 생기면 목록이 아니라 그 파일의 문구를 일반 명사(「다른 사내 저장소」·「공용 배포 라이브러리(비공개)」)로 바꾼다.
#
#   bash scripts/ci/check-public-names.sh            이 저장소를 검사한다
#   ROOT=<git 폴더> bash scripts/ci/check-public-names.sh   다른 git 저장소를 검사한다(시험용)
#   bash scripts/ci/check-public-names.sh --words    낱말을 한 줄씩 찍는다(시험이 나쁜 예를 만들 때 쓴다)
set -uo pipefail

words() {
  printf '%s\n' \
    "jenkins""-""shared" \
    "code""mit" \
    "sandcorp""-""metrics" \
    "farrar""142" \
    "ghcr""-push-""token" \
    "discord""-deploy-""webhook" \
    "github""-ssh-""credentials-id" \
    "i7""-8""700" \
    "/server""/jenkins" \
    "180""95" \
    "prod.""ora""cle" \
    "nginx.""ora""cle" \
    "ora""cle""-zero" \
    "sandcorp""Deploy" \
    "ora""cle" \
    "mac""(대체" \
    "대체"" ho""me" \
    "mac"" 우선" \
    "옛 이름"" su""b" \
    "대""장" \
    "조율""자" \
    "port""folio" \
    "AI-""Trend" \
    "resource-server-token""-validation" \
    "reference""_validator"
}

if [ "${1:-}" = "--words" ]; then words; exit 0; fi

root="${ROOT:-$(cd "$(dirname "$0")/../.." && pwd)}"
hits="$(words | git -C "$root" grep -n -i -I -F -f - 2>/dev/null | cut -d: -f1,2)"
if [ -n "$hits" ]; then
  echo "✗ 공개 저장소에 둘 수 없는 이름이 남아 있다(파일:줄 — 일반 명사로 바꾼다):" >&2
  echo "$hits" | sed 's/^/    /' >&2
  exit 1
fi
echo "✓ 공개 저장소에 둘 수 없는 이름 없음"
