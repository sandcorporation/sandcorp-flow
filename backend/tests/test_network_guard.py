"""시험 바깥 망 이름 해석 차단(A12)과 시험 마감(E1) 장치가 일하는지."""

import socket

import pytest

import network_guard


@pytest.mark.parametrize("host", ["example.com", "api.openai.com", "EXAMPLE.COM.", "evil.example.org", b"example.com"])
def test_outside_names_are_blocked(host):
    assert network_guard.is_outside_name(host)


@pytest.mark.parametrize(
    "host",
    ["localhost", "127.0.0.1", "::1", "10.0.0.5", "127.1", "0x7f.0.0.1", "db-test", "redis-test", "fake-llm", "ollama-test",
     "flow.flowtest.test", "a.localhost", "x.invalid", None, ""],
)
def test_local_and_compose_names_pass(host):
    assert not network_guard.is_outside_name(host)


def test_guard_is_installed_for_the_session():
    # 세션 픽스처(conftest._block_outside_name_resolution)가 켜져 있어 외부 이름은 실제 DNS 에 닿기 전에 실패한다
    with pytest.raises(network_guard.OutsideNameResolution):
        socket.getaddrinfo("example.com", 443)
    with pytest.raises(network_guard.OutsideNameResolution):
        socket.gethostbyname("example.com")


def test_localhost_still_resolves():
    assert socket.getaddrinfo("localhost", 80)
