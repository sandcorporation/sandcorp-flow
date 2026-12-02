"""전환 전 확인(#428 리뷰) — 키트 관문이 `AUTH_JWKS_URL`을 가져올 수 있는지.

키트 JWKS 전송기는 JWKS 주소가 issuer와 같은 출처면 그 출처만 허용하는 `configured` 전송기(사설 주소 허용, 리다이렉트를 따라가지 않음),
다른 출처면 `public` 전송기(https 443만, 사설 주소 거부)다. 못 가져오면 키트 검증기는 정상 토큰도 401로 돌린다.
`manage.py check_mcp_jwks`가 같은 전송으로 가져와 보고 시스템 검사 `flow_mcp.W001`이 다른 출처 설정을 미리 경고한다(시작을 막지 않는다).
관문의 네트워크(해석기·연결기)만 `FakeNetwork` 대역이고 전송기·JWKS 읽기는 실제 코드다.
"""

from __future__ import annotations

import json
from io import StringIO

import pytest
from django.core.checks import run_checks
from django.core.management import CommandError, call_command

from mcp_helpers import clock, flow_validator, signer  # noqa: F401 — 픽스처
from kit_fakes import PUBLIC_IP
from sandcorp_kit.auth.jwks import clear_jwks_caches
from sandcorp_kit.auth.outbound import use_network
from sandcorp_kit.core.outbound.testing import FakeNetwork, FakeReply


def run() -> str:
    out = StringIO()
    call_command("check_mcp_jwks", stdout=out)
    return out.getvalue()


def test_probe_reports_the_published_keys(signer) -> None:  # noqa: F811
    output = run()

    assert "OK" in output and signer.jwks.key.kid in output


def test_probe_fails_on_a_redirect_from_the_same_origin(settings) -> None:
    """같은 출처 전송기는 리다이렉트를 따라가지 않는다 — JWKS 주소가 옮겨 갔으면 전환 뒤 정상 토큰도 401이다."""
    net = FakeNetwork({"auth.sandcorp.co.kr": [PUBLIC_IP]})
    net.route(settings.AUTH_JWKS_URL, lambda _r: FakeReply(301, {"Location": "https://auth.sandcorp.co.kr/new/jwks.json"}))

    with use_network(net.network), pytest.raises(CommandError, match="301"):
        run()


def test_probe_fails_on_a_private_address_for_another_origin(settings) -> None:
    """issuer와 다른 출처의 JWKS 주소는 공용 전송기라 사설 주소를 거부한다."""
    settings.AUTH_JWKS_URL = "https://jwks.example.test/jwks.json"
    net = FakeNetwork({"jwks.example.test": ["10.0.0.5"]})
    net.reply(settings.AUTH_JWKS_URL, json={"keys": []})

    with use_network(net.network), pytest.raises(CommandError, match="private_address"):
        run()


def test_probe_fails_on_a_non_jwks_document(settings) -> None:
    net = FakeNetwork({"auth.sandcorp.co.kr": [PUBLIC_IP]})
    net.reply(settings.AUTH_JWKS_URL, json={"nokeys": True})

    with use_network(net.network), pytest.raises(CommandError, match="JWK"):
        run()


def test_probe_fails_when_no_key_is_usable(settings) -> None:
    net = FakeNetwork({"auth.sandcorp.co.kr": [PUBLIC_IP]})
    net.reply(settings.AUTH_JWKS_URL, json={"keys": []})

    with use_network(net.network), pytest.raises(CommandError, match="키가 없다"):
        run()


def test_probe_ignores_stale_jwks_cache(signer, settings) -> None:  # noqa: F811
    """확인은 캐시가 아니라 매번 새로 가져온다."""
    from sandcorp_kit.auth.jwks import jwks_cache

    jwks_cache(settings.AUTH_JWKS_URL, issuer=settings.AUTH_ISSUER).key_for(signer.jwks.key.kid)  # 캐시를 채운다
    net = FakeNetwork({"auth.sandcorp.co.kr": [PUBLIC_IP]})
    net.reply(settings.AUTH_JWKS_URL, status=500)

    with use_network(net.network), pytest.raises(CommandError, match="500"):
        run()
    clear_jwks_caches()


# ── 시스템 검사(경고) ────────────────────────────────────────────────────────────


def _ids() -> set[str]:
    return {m.id for m in run_checks() if m.id}


def test_default_jwks_url_raises_no_warning() -> None:
    assert "flow_mcp.W001" not in _ids()


def test_other_origin_jwks_url_warns_when_kit_validator_is_on(settings) -> None:
    settings.AUTH_JWKS_URL = "https://jwks.example.test/jwks.json"
    settings.FLOW_MCP_TOKEN = "kit"

    found = [m for m in run_checks() if m.id == "flow_mcp.W001"]

    assert len(found) == 1 and found[0].level < 40  # 경고 — 오류가 아니다
    assert "check_mcp_jwks" in (found[0].hint or "")


def test_other_origin_is_silent_on_the_authkit_rollback(settings) -> None:
    settings.AUTH_JWKS_URL = "https://jwks.example.test/jwks.json"
    settings.FLOW_MCP_TOKEN = "authkit"

    assert "flow_mcp.W001" not in _ids()


@pytest.mark.parametrize(
    "jwks_url",
    [
        "https://AUTH.sandcorp.co.kr:443/.well-known/jwks.json",  # 대문자 호스트·기본 포트 명시 = 같은 출처
        "HTTPS://auth.sandcorp.co.kr/.well-known/jwks.json",
    ],
)
def test_same_origin_spelled_differently_does_not_warn(settings, jwks_url: str) -> None:
    settings.AUTH_JWKS_URL = jwks_url
    settings.FLOW_MCP_TOKEN = "kit"

    assert "flow_mcp.W001" not in _ids()


@pytest.mark.parametrize("jwks_url", ["ftp://auth.sandcorp.co.kr/jwks.json", "https://user@auth.sandcorp.co.kr/jwks.json", "https://auth.sandcorp.co.kr:0/jwks.json", ""])
def test_unparseable_jwks_url_warns(settings, jwks_url: str) -> None:
    """키트 관문이 해석하지 못하는 주소면 받기가 거부되므로 경고한다(다른 출처로 보든 말든)."""
    settings.AUTH_JWKS_URL = jwks_url
    settings.FLOW_MCP_TOKEN = "kit"

    assert "flow_mcp.W001" in _ids()
