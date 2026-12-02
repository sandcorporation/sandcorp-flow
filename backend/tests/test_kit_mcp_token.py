"""F03(#431) — MCP Bearer 검증기를 키트 `validate_access_token`으로(`FLOW_MCP_TOKEN=kit`). 응답 모양은 authkit 경로와 같다.

각 시험을 `[authkit|kit]` 두 값에 돌린다. 토큰은 시험용 Ed25519 키로 실제 서명하고, 외부 경계(JWKS 네트워크·시계)만 대역이다
(authkit 쪽 `authkit_fakes.FakeJwks`, 키트 쪽 같은 키를 `kit_fakes.kit_jwks`가 `AUTH_JWKS_URL`에 낸다). 검증기·DB·뷰는 실제 객체다.
"""

from __future__ import annotations

import pytest
from django.conf import settings
from cryptography.hazmat.primitives.asymmetric import rsa
from django.http import HttpResponse
from django.test import Client, RequestFactory

from apps.mcp import views
from kit_fakes import TOKEN_MODES, mode  # noqa: F401 — mode 는 픽스처
from authkit_fakes import ISSUER, MEMBER_SUB, OWNER, FixedClock, Signer
from mcp_helpers import MCP, MCP_METADATA, API, clock, flow_validator, mcp_token, owner_token, post, rpc, signer  # noqa: F401 — 픽스처
from sandcorp_authkit.testing import SigningKey
from sandcorp_authkit.tokens import AccessToken
from sandcorp_kit.audit.models import AuditEvent

pytestmark = pytest.mark.django_db

MODES = TOKEN_MODES
INVALID = MCP_METADATA + ', error="invalid_token"'


def _list(token: str | None):
    return post(rpc("tools/list"), token)


# ── 통과 ───────────────────────────────────────────────────────────────────────


def test_valid_owner_token(mode: str, signer: Signer) -> None:  # noqa: F811
    response = _list(owner_token(signer))

    assert response.status_code == 200
    assert response.json()["result"]["tools"]


def test_valid_member_token(mode: str, signer: Signer) -> None:  # noqa: F811
    response = _list(mcp_token(signer))

    assert response.status_code == 200
    assert response.json()["result"]["tools"]


def test_fed_owner_token_allowed_for_mcp(mode: str, signer: Signer) -> None:  # noqa: F811
    """S3b — 소셜 세션(`amr: ["fed"]`) 소유자 토큰은 Operator 기능만 닫히고 MCP는 멤버십대로 쓴다."""
    response = _list(signer.token(aud=MCP, scope="flow.read flow.write", amr=["fed"]))

    assert response.status_code == 200
    assert response.json()["result"]["tools"]


# ── 거부(401) ──────────────────────────────────────────────────────────────────


def _assert_401(response) -> None:
    assert response.status_code == 401
    assert response.json() == {"error": "unauthorized"}
    assert response["WWW-Authenticate"] == INVALID


def test_no_token_401_without_error(mode: str) -> None:
    response = _list(None)

    assert response.status_code == 401
    assert response["WWW-Authenticate"] == MCP_METADATA  # 토큰이 없으면 `error`가 없다


def test_expired_401(mode: str, signer: Signer, clock: FixedClock) -> None:  # noqa: F811
    token = mcp_token(signer, exp=int(clock.now().timestamp()) + 60)
    clock.advance(60 + 31)  # exp + 30초 여유 지남

    _assert_401(_list(token))


def test_wrong_audience_401(mode: str, signer: Signer) -> None:  # noqa: F811
    _assert_401(_list(signer.member_token(aud=API, scope="flow.read")))


def test_wrong_issuer_401(mode: str, signer: Signer) -> None:  # noqa: F811
    _assert_401(_list(mcp_token(signer, iss="https://evil.example")))
    _assert_401(_list(mcp_token(signer, iss=ISSUER + "/")))  # 끝 `/`도 다른 문자열


def test_bad_signature_401(mode: str, signer: Signer) -> None:  # noqa: F811
    other = SigningKey(kid=signer.jwks.key.kid)  # 같은 kid, 다른 개인키
    claims = signer.claims(sub=MEMBER_SUB, acct="member", aud=MCP, scope="flow.read")

    _assert_401(_list(other.sign(claims)))


def test_unknown_kid_401(mode: str, signer: Signer) -> None:  # noqa: F811
    unpublished = SigningKey(kid="unpublished")
    claims = signer.claims(sub=MEMBER_SUB, acct="member", aud=MCP, scope="flow.read")

    _assert_401(_list(unpublished.sign(claims)))


def test_rs256_rejected(mode: str, signer: Signer) -> None:  # noqa: F811
    """JWKS에 RSA 공개키(`rsa-key`)가 **실려 있어도** RS256 토큰은 두 경로 모두 거부 — 알고리즘 허용이 넓어지면 이 시험이 깨진다."""
    import jwt
    from jwt.algorithms import RSAAlgorithm

    from sandcorp_kit.auth.jwks import jwks_cache

    private = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    jwk = {**RSAAlgorithm.to_jwk(private.public_key(), as_dict=True), "kid": "rsa-key", "alg": "RS256", "use": "sig"}
    signer.jwks.document = {"keys": [*signer.jwks.document["keys"], jwk]}  # type: ignore[index]
    # 전제: 키트 JWKS 캐시는 이 RSA 키를 쓸 수 있는 키로 받아 둔다(그래서 거부는 키가 없어서가 아니라 알고리즘 때문이다).
    assert jwks_cache(settings.AUTH_JWKS_URL, issuer=settings.AUTH_ISSUER).key_for("rsa-key") is not None
    claims = signer.claims(sub=MEMBER_SUB, acct="member", aud=MCP, scope="flow.read")
    token = jwt.encode(claims, private, algorithm="RS256", headers={"kid": "rsa-key", "typ": "JWT"})

    _assert_401(_list(token))


def test_missing_scope_claim_401(mode: str, signer: Signer) -> None:  # noqa: F811
    _assert_401(_list(signer.member_token(aud=MCP, scope=None)))


def test_scope_claim_not_a_string_401(mode: str, signer: Signer) -> None:  # noqa: F811
    _assert_401(_list(signer.member_token(aud=MCP, scope=["flow.read"])))


def test_bad_amr_401(mode: str, signer: Signer) -> None:  # noqa: F811
    _assert_401(_list(signer.token(aud=MCP, scope="flow.read", amr="fed")))  # 목록이 아니다
    _assert_401(_list(signer.token(aud=MCP, scope="flow.read", amr=["fed", 1])))


def test_not_owner_sub_401(mode: str, signer: Signer) -> None:  # noqa: F811
    _assert_401(_list(signer.token(aud=MCP, scope="flow.read", sub="someone-else")))  # `acct` 없음 = 대표여야 한다


def test_owner_sub_unset_rejects_owner_tokens(mode: str, signer: Signer, settings) -> None:  # noqa: F811
    settings.AUTH_OWNER_SUB = ""

    _assert_401(_list(owner_token(signer)))
    assert _list(mcp_token(signer)).status_code == 200  # 멤버는 그대로


def test_bad_member_sub_401(mode: str, signer: Signer) -> None:  # noqa: F811
    _assert_401(_list(signer.member_token(aud=MCP, scope="flow.read", sub="m_not-a-ulid")))
    _assert_401(_list(signer.token(aud=MCP, scope="flow.read", acct="admin", sub=MEMBER_SUB)))  # 모르는 `acct`


def test_token_is_taken_as_sent_without_trimming(mode: str, signer: Signer) -> None:  # noqa: F811
    client = Client(headers={"Authorization": f"Bearer  {mcp_token(signer)}"})  # 공백 둘 = 토큰이 ` x`

    response = client.post("/mcp", data="{}", content_type="application/json")

    _assert_401(response)


# ── 거부(403) ──────────────────────────────────────────────────────────────────


def test_base_scope_missing_403(mode: str, signer: Signer) -> None:  # noqa: F811
    """S5b — `flow.read`가 없으면 아무 POST도 도구 단계 전에 403."""
    response = _list(mcp_token(signer, scope="flow.write"))

    assert response.status_code == 403
    assert response.json() == {"error": "forbidden"}
    assert response["WWW-Authenticate"] == 'Bearer error="insufficient_scope", scope="flow.read"'


# ── 같은 응답 · 같은 결과 ───────────────────────────────────────────────────────


def test_response_bodies_identical(signer: Signer, clock: FixedClock, settings) -> None:  # noqa: F811
    """두 스위치 값의 상태·본문·머리가 같다(거부 모양 불변)."""
    cases = {
        "missing": lambda: None,
        "garbage": lambda: "not-a-jwt",
        "wrong_aud": lambda: signer.member_token(aud=API, scope="flow.read"),
        "wrong_iss": lambda: mcp_token(signer, iss="https://evil.example"),
        "no_scope_claim": lambda: signer.member_token(aud=MCP, scope=None),
        "not_owner": lambda: signer.token(aud=MCP, scope="flow.read", sub="someone-else"),
        "bad_member_sub": lambda: signer.member_token(aud=MCP, scope="flow.read", sub="m_x"),
        "base_scope_missing": lambda: mcp_token(signer, scope="flow.write"),
        "ok": lambda: mcp_token(signer, scope="flow.read"),
    }
    seen: dict[str, dict[str, tuple]] = {}
    for mode in MODES:
        settings.FLOW_MCP_TOKEN = mode
        for name, make in cases.items():
            response = _list(make())
            seen.setdefault(name, {})[mode] = (
                response.status_code,
                response.content if response.status_code != 200 else response.json()["result"].keys(),
                response.get("WWW-Authenticate"),
                response["Content-Type"],
            )

    for name, by_mode in seen.items():
        assert by_mode["authkit"] == by_mode["kit"], name
    assert seen["missing"]["kit"][0] == 401 and seen["base_scope_missing"]["kit"][0] == 403 and seen["ok"]["kit"][0] == 200


def _request(token: str):
    return RequestFactory().post("/mcp", data="{}", content_type="application/json", headers={"Authorization": f"Bearer {token}"})


async def _authenticate(token: str):
    request = _request(token)
    result = await views._authenticate(request)
    return request, result


async def test_flow_mcp_token_set_by_both(mode: str, signer: Signer) -> None:  # noqa: F811
    """성공하면 두 경로 모두 `request.flow_mcp_token`에 같은 authkit `AccessToken`을 둔다 — 키트 `kit_access_token`은 만들지 않는다."""
    token = mcp_token(signer, scope="flow.read flow.write", jti="jti-7")
    expected_iat = int(signer.clock.now().timestamp())

    request, result = await _authenticate(token)

    assert isinstance(result, AccessToken)
    assert request.flow_mcp_token is result
    assert result == AccessToken(
        sub=MEMBER_SUB,
        client_id="client-123",
        scopes=frozenset({"flow.read", "flow.write"}),
        jti="jti-7",
        iat=expected_iat,
        exp=expected_iat + 600,
        acct="member",
        via_social=False,
    )
    assert not hasattr(request, "kit_access_token")


async def test_flow_mcp_token_carries_owner_and_social_flags(mode: str, signer: Signer) -> None:  # noqa: F811
    request, result = await _authenticate(signer.token(aud=MCP, scope="flow.read", amr=["fed"]))

    assert isinstance(result, AccessToken)
    assert (result.sub, result.acct, result.via_social) == (OWNER, None, True)
    assert request.flow_mcp_token == result


async def test_flow_mcp_token_unset_on_denial(mode: str, signer: Signer) -> None:  # noqa: F811
    request, result = await _authenticate("not-a-jwt")

    assert isinstance(result, HttpResponse) and result.status_code == 401
    assert not hasattr(request, "flow_mcp_token")


# ── 차이 하나(D2) ───────────────────────────────────────────────────────────────


def test_future_nbf_rejected_only_by_kit(signer: Signer, clock: FixedClock, settings) -> None:  # noqa: F811
    """D2 — `nbf`가 미래인 토큰은 authkit 경로가 통과시키고(`nbf`를 안 본다) 키트 경로는 401."""
    future = int(clock.now().timestamp()) + 3600
    token = mcp_token(signer, nbf=future)
    settings.FLOW_MCP_TOKEN = "authkit"
    assert _list(token).status_code == 200
    settings.FLOW_MCP_TOKEN = "kit"
    _assert_401(_list(token))
    clock.advance(3600)  # 때가 되면 통과한다
    assert _list(mcp_token(signer, nbf=future)).status_code == 200


def test_other_typ_header_rejected_only_by_kit(signer: Signer, clock: FixedClock, settings) -> None:  # noqa: F811
    """키트는 신뢰 발급자의 `typ` 헤더(`jwt`, 대소문자 무시)를 본다 — sandcorp-auth 는 늘 `JWT`로 낸다. authkit 경로는 `typ`을 보지 않는다."""
    claims = signer.claims(sub=MEMBER_SUB, acct="member", aud=MCP, scope="flow.read")
    token = signer.sign(claims, headers={"kid": signer.jwks.key.kid, "typ": "at+jwt"})
    settings.FLOW_MCP_TOKEN = "authkit"
    assert _list(token).status_code == 200
    settings.FLOW_MCP_TOKEN = "kit"
    _assert_401(_list(token))


# ── 키트 쪽 부작용·설정 ─────────────────────────────────────────────────────────


def test_kit_path_leaves_no_kit_rows(signer: Signer, clock: FixedClock, settings) -> None:  # noqa: F811
    """토큰 거부는 flow가 authkit `deny()`로 응답한다 — 키트 `reject()`·보안 기록(`kit_audit`)은 부르지 않는다."""
    settings.FLOW_MCP_TOKEN = "kit"
    before = AuditEvent._base_manager.count()
    _list("not-a-jwt")
    _list(mcp_token(signer, iss="https://evil.example"))
    _list(mcp_token(signer, scope="flow.write"))
    _list(mcp_token(signer))

    assert AuditEvent._base_manager.count() == before


def test_not_configured_503(mode: str, signer: Signer, settings) -> None:  # noqa: F811
    settings.AUTH_ISSUER = ""

    response = _list(mcp_token(signer))

    assert response.status_code == 503
    assert response.json() == {"error": "auth_not_configured"}
