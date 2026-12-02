"""F05(#433 덧붙임) — MCP 토큰 거절 사유 로그. 거절하면 경고 한 줄(사유·`kid`·`alg`·`iss`·`aud`), 토큰·서명·sub는 안 남긴다.

토큰이 아예 없는 요청(커넥터의 첫 요청)은 경고가 없다.
"""

from __future__ import annotations

import logging

import pytest
from cryptography.hazmat.primitives.asymmetric import rsa

from authkit_fakes import ISSUER, MEMBER_SUB, FixedClock, Signer
from mcp_helpers import API, MCP, clock, flow_validator, mcp_token, post, rpc, signer  # noqa: F401 — 픽스처
from sandcorp_authkit.testing import SigningKey

pytestmark = pytest.mark.django_db

LOGGER = "apps.mcp.auth_log"


def _ping(token: str | None):
    return post(rpc("ping"), token)


def _lines(caplog: pytest.LogCaptureFixture) -> list[logging.LogRecord]:
    return [r for r in caplog.records if r.name == LOGGER and r.levelno >= logging.WARNING]


def _fields(record: logging.LogRecord) -> dict[str, str]:
    """`MCP token rejected: reason=… kid=… alg=… iss=… aud=…` 한 줄을 칸으로."""
    head, _, rest = record.getMessage().partition(": ")
    assert head == "MCP token rejected"
    return dict(pair.split("=", 1) for pair in rest.split(" "))


def _assert_no_secrets(record: logging.LogRecord, token: str) -> None:
    text = record.getMessage() + " " + str(record.args) + " " + (record.exc_text or "")
    header, payload, signature = token.split(".")
    for secret in (token, payload, signature, MEMBER_SUB, "@"):
        assert secret not in text
    assert "\n" not in record.getMessage()


def _expect(caplog: pytest.LogCaptureFixture, token: str, **expected: str) -> None:
    lines = _lines(caplog)
    assert len(lines) == 1
    fields = _fields(lines[0])
    assert {k: fields[k] for k in expected} == expected
    _assert_no_secrets(lines[0], token)


def test_expired(signer: Signer, clock: FixedClock, caplog) -> None:  # noqa: F811
    token = mcp_token(signer, exp=int(clock.now().timestamp()) + 60)
    clock.advance(60 + 31)

    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert _ping(token).status_code == 401

    _expect(caplog, token, reason="expired", kid=signer.jwks.key.kid, alg="EdDSA", iss=ISSUER, aud=MCP)


def test_wrong_audience(signer: Signer, caplog) -> None:  # noqa: F811
    token = signer.member_token(aud=API, scope="flow.read")

    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert _ping(token).status_code == 401

    _expect(caplog, token, reason="audience", kid=signer.jwks.key.kid, iss=ISSUER, aud=API)


def test_wrong_issuer(signer: Signer, caplog) -> None:  # noqa: F811
    token = mcp_token(signer, iss="https://evil.example")

    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert _ping(token).status_code == 401

    # 키트는 신뢰 목록에 없는 발급자를 먼저 걸러 이름이 다르다 — 어느 쪽이든 발급자 사유다.
    _expect(caplog, token, reason="untrusted_issuer", iss="https://evil.example", aud=MCP)


def test_bad_signature(signer: Signer, caplog) -> None:  # noqa: F811
    other = SigningKey(kid=signer.jwks.key.kid)  # 같은 kid, 다른 개인키
    token = other.sign(signer.claims(sub=MEMBER_SUB, acct="member", aud=MCP, scope="flow.read"))

    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert _ping(token).status_code == 401

    _expect(caplog, token, reason="signature", kid=signer.jwks.key.kid, alg="EdDSA")


def test_unknown_kid(signer: Signer, caplog) -> None:  # noqa: F811
    token = SigningKey(kid="unpublished").sign(signer.claims(sub=MEMBER_SUB, acct="member", aud=MCP, scope="flow.read"))

    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert _ping(token).status_code == 401

    _expect(caplog, token, reason="unknown_kid", kid="unpublished")


def test_wrong_alg(signer: Signer, caplog) -> None:  # noqa: F811
    import jwt
    from jwt.algorithms import RSAAlgorithm

    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    jwk = {**RSAAlgorithm.to_jwk(private.public_key(), as_dict=True), "kid": "rsa-key", "alg": "RS256", "use": "sig"}
    signer.jwks.document = {"keys": [*signer.jwks.document["keys"], jwk]}  # type: ignore[index]
    claims = signer.claims(sub=MEMBER_SUB, acct="member", aud=MCP, scope="flow.read")
    token = jwt.encode(claims, private, algorithm="RS256", headers={"kid": "rsa-key", "typ": "JWT"})

    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert _ping(token).status_code == 401

    _expect(caplog, token, reason="alg", kid="rsa-key", alg="RS256")


@pytest.mark.parametrize("case", ["unknown_acct", "foreign_owner_sub"])
def test_account_rule(case: str, signer: Signer, caplog) -> None:  # noqa: F811
    """계정 규칙 거절(모르는 `acct`·대표가 아닌 `acct` 없는 sub)은 사유 `account`."""
    if case == "unknown_acct":
        token = signer.token(aud=MCP, scope="flow.read", acct="robot", sub=MEMBER_SUB)
    else:
        token = signer.token(aud=MCP, scope="flow.read", sub="someone-else")  # `acct` 없음 = 대표여야 한다

    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert _ping(token).status_code == 401

    _expect(caplog, token, reason="account", kid=signer.jwks.key.kid, iss=ISSUER, aud=MCP)


def test_other_typ_header_reason_is_typ(signer: Signer, settings, caplog) -> None:  # noqa: F811
    """`typ` 헤더가 다른 토큰은 거절한다 — 사유 `typ`."""
    claims = signer.claims(sub=MEMBER_SUB, acct="member", aud=MCP, scope="flow.read")
    token = signer.sign(claims, headers={"kid": signer.jwks.key.kid, "typ": "at+jwt"})

    with caplog.at_level(logging.INFO, logger=LOGGER):
        status = _ping(token).status_code

    assert status == 401
    _expect(caplog, token, reason="typ", kid=signer.jwks.key.kid, iss=ISSUER, aud=MCP)


def test_future_nbf_reason_is_not_yet_valid(signer: Signer, clock: FixedClock, caplog) -> None:  # noqa: F811
    """`nbf`가 미래인 토큰은 거절한다(D2) — 사유 `not_yet_valid`."""
    token = mcp_token(signer, nbf=int(clock.now().timestamp()) + 3600)

    with caplog.at_level(logging.INFO, logger=LOGGER):
        status = _ping(token).status_code

    assert status == 401
    _expect(caplog, token, reason="not_yet_valid", kid=signer.jwks.key.kid, iss=ISSUER, aud=MCP)


def test_malformed_token_has_no_header_fields(caplog) -> None:
    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert _ping("not-a-jwt").status_code == 401

    lines = _lines(caplog)
    assert len(lines) == 1
    assert _fields(lines[0]) == {"reason": "malformed", "kid": "-", "alg": "-", "iss": "-", "aud": "-"}
    assert "not-a-jwt" not in lines[0].getMessage()


def test_base_scope_missing(signer: Signer, caplog) -> None:  # noqa: F811
    """유효한 토큰이 `flow.read`가 없어 403 — 그래도 사유 한 줄(`scope`)."""
    token = mcp_token(signer, scope="flow.write")

    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert _ping(token).status_code == 403

    _expect(caplog, token, reason="scope", kid=signer.jwks.key.kid, iss=ISSUER, aud=MCP)


def test_base_scope_missing_answers_a_json_rpc_insufficient_scope(signer: Signer) -> None:  # noqa: F811
    """`tools/list` 도 도구 스코프 거부와 같은 JSON-RPC 꼴로, 필요한 스코프를 알려 거절한다(#566)."""
    response = post(rpc("tools/list", id=7), mcp_token(signer, scope="flow.write"))

    assert response.status_code == 403
    assert 'error="insufficient_scope"' in response["WWW-Authenticate"] and 'scope="flow.read"' in response["WWW-Authenticate"]
    body = response.json()
    assert body["id"] == 7 and body["jsonrpc"] == "2.0"
    assert body["error"]["data"] == {"error": "insufficient_scope", "scope": "flow.read"}
    assert body["error"]["message"].startswith("insufficient_scope: ") and "flow.read 스코프가 필요합니다" in body["error"]["message"]


def test_base_scope_missing_with_an_unreadable_body_still_answers_403(signer: Signer) -> None:  # noqa: F811
    response = post(None, mcp_token(signer, scope="flow.write"), raw=b"{not json")

    assert response.status_code == 403 and response.json()["id"] is None


def test_hostile_header_values_cannot_forge_log_lines(signer: Signer, caplog) -> None:  # noqa: F811
    """토큰 머리·클레임은 공격자 값이다 — 줄바꿈·긴 값·문자열이 아닌 값이 로그 줄을 깨지 못한다."""
    hostile = "k\nreason=fake " + "x" * 500
    claims = signer.claims(sub=MEMBER_SUB, acct="member", aud=[MCP, 5], scope="flow.read", iss=hostile)
    token = signer.sign(claims, headers={"kid": hostile, "typ": "JWT"})

    with caplog.at_level(logging.INFO, logger=LOGGER):
        assert _ping(token).status_code == 401

    lines = _lines(caplog)
    assert len(lines) == 1
    message = lines[0].getMessage()
    assert "\n" not in message and len(message) < 600
    assert message.count("reason=") == 1


def test_no_token_logs_no_warning(caplog) -> None:
    with caplog.at_level(logging.DEBUG, logger=LOGGER):
        response = _ping(None)

    assert response.status_code == 401
    assert _lines(caplog) == []


def test_accepted_token_logs_nothing(signer: Signer, caplog) -> None:  # noqa: F811
    with caplog.at_level(logging.DEBUG, logger=LOGGER):
        assert _ping(mcp_token(signer, scope="flow.read")).status_code == 200

    assert [r for r in caplog.records if r.name == LOGGER] == []


def test_not_configured_logs_no_rejection(signer: Signer, settings, caplog) -> None:  # noqa: F811
    """설정이 비어 503인 것은 토큰 거절이 아니다."""
    settings.AUTH_ISSUER = ""

    with caplog.at_level(logging.DEBUG, logger=LOGGER):
        assert _ping(mcp_token(signer, scope="flow.read")).status_code == 503

    assert _lines(caplog) == []
