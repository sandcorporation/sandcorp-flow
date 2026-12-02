"""sandcorp-kit 시험 대역(#428) — 키트 검증기가 보는 외부 경계(JWKS 네트워크·시계)를 authkit 시험 대역과 같은 키·시계로 맞춘다.

키트 쪽 JWKS는 `sandcorp_kit.core.outbound.testing.FakeNetwork`로 `AUTH_JWKS_URL`에 내고(`sandcorp_kit.auth.outbound.use_network`),
시계는 flow 시험 시계(`authkit_fakes.FixedClock`)를 그대로 키트 시계로 쓴다(`sandcorp_kit.core.clock.use_clock`) — 한 시계가 둘을 함께 움직인다.
키트 검증기·JWKS 캐시·서명 확인은 모두 실제 객체다.
"""

from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import datetime
from urllib.parse import urlsplit

import pytest
from django.conf import settings

from authkit_fakes import FakeJwks, FixedClock
from sandcorp_kit.auth.jwks import clear_jwks_caches
from sandcorp_kit.auth.outbound import use_network
from sandcorp_kit.core.clock import use_clock
from sandcorp_kit.core.outbound.testing import FakeNetwork, FakeReply
from sandcorp_kit.core.outbound.wire import Request

PUBLIC_IP = "93.184.215.14"


class SharedClock:
    """키트 `Clock` 프로토콜 — flow 시험 시계를 가리킨다(시계를 한 곳에서만 움직인다)."""

    def __init__(self, clock: FixedClock) -> None:
        self._clock = clock

    def now(self) -> datetime:
        return self._clock.now()


@contextmanager
def kit_jwks(jwks: FakeJwks, clock: FixedClock) -> Iterator[FakeNetwork]:
    """`AUTH_JWKS_URL`에 `jwks`의 현재 문서를 내는 가짜 네트워크와 flow 시계를 키트에 끼운다."""
    url = urlsplit(settings.AUTH_JWKS_URL)
    net = FakeNetwork({url.hostname or "": [PUBLIC_IP]})

    def serve(_request: Request) -> FakeReply:
        return FakeReply(200, {"Content-Type": "application/json"}, json.dumps(jwks.document).encode())

    net.route(settings.AUTH_JWKS_URL, serve)
    clear_jwks_caches()
    try:
        with use_clock(SharedClock(clock)), use_network(net.network):
            yield net
    finally:
        clear_jwks_caches()


TOKEN_MODES = ["authkit", "kit"]


@pytest.fixture(params=TOKEN_MODES)
def mode(request: pytest.FixtureRequest, settings) -> str:
    """`FLOW_MCP_TOKEN` 값(authkit|kit). JWKS·시계 대역은 `mcp_helpers.flow_validator`(autouse)가 두 검증기 몫을 함께 끼운다."""
    settings.FLOW_MCP_TOKEN = request.param
    return request.param


ENGINES = ["legacy", "kit"]


@pytest.fixture(params=ENGINES)
def engine(request: pytest.FixtureRequest, settings) -> str:
    """`FLOW_MCP_ENGINE` 값(legacy|kit). 두 엔진이 같은 외부 경계(JWKS·시계) 위에서 도는 같은 뷰다."""
    settings.FLOW_MCP_ENGINE = request.param
    return request.param
