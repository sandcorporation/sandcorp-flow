"""시험 바깥 망 이름 해석 차단(CI 기법 A12) — 시험이 실수로 외부 주소를 해석하러 나가면 실패시킨다.

백엔드 시험은 DB·Redis·fake-llm 만 부른다(임베딩·LLM 은 결정적 가짜, 테넌트 URL 은 `Network` 대역). 외부 이름을 풀려는 호출은
대역을 빠뜨린 실수이거나 느리고 흔들리는 시험의 시작이라 `socket.getaddrinfo`·`gethostbyname` 에서 막는다.

통과: IP 글자, `localhost`, 점이 없는 이름(compose 서비스 — db-test·redis-test·fake-llm·ollama-test), 예약 꼬리(.test .localhost .invalid .example).
막힘: 그 밖의 이름(example.com 포함 — 진짜로 풀리는 이름이다).
"""

from __future__ import annotations

import ipaddress
import socket

_RESERVED_SUFFIXES = (".localhost", ".test", ".invalid", ".example", ".internal")


class OutsideNameResolution(OSError):
    """시험이 외부 이름을 풀려 했다."""


def is_outside_name(host: object) -> bool:
    """풀려는 이름이 시험 바깥(공용 DNS)을 가리키나."""
    if host is None or host == "":
        return False
    if isinstance(host, bytes):
        host = host.decode("ascii", "ignore")
    name = str(host).strip().rstrip(".").lower()
    if not name or name == "localhost" or "." not in name:  # 점 없는 이름: compose 서비스, IPv6 글자(::1)
        return False
    try:
        ipaddress.ip_address(name.split("%", 1)[0])
        return False
    except ValueError:
        pass
    try:  # getaddrinfo 가 IP 로 읽는 옛 표기(127.1·0x7f.0.0.1)
        socket.inet_aton(name)
        return False
    except OSError:
        pass
    return not name.endswith(_RESERVED_SUFFIXES)


def install(monkeypatch) -> None:
    """socket 의 이름 해석 함수를 감싼다. pytest.MonkeyPatch 가 끝에 되돌린다."""
    real_getaddrinfo = socket.getaddrinfo
    real_gethostbyname = socket.gethostbyname

    def guarded_getaddrinfo(host, *args, **kwargs):
        if is_outside_name(host):
            raise OutsideNameResolution(f"시험 중 외부 이름 해석 차단(A12): {host!r} — 대역(Network resolver·fake-llm)을 쓴다")
        return real_getaddrinfo(host, *args, **kwargs)

    def guarded_gethostbyname(host):
        if is_outside_name(host):
            raise OutsideNameResolution(f"시험 중 외부 이름 해석 차단(A12): {host!r}")
        return real_gethostbyname(host)

    monkeypatch.setattr(socket, "getaddrinfo", guarded_getaddrinfo)
    monkeypatch.setattr(socket, "gethostbyname", guarded_gethostbyname)
