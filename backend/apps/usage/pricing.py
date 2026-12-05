"""모델 단가 조회 — 표는 키트 ``USAGE["PRICES"]``(설정이 ``model_prices.toml`` 에서 채운다, 출처·기준일은 그 파일 머리말).

모르는 모델은 ``None``(비용 모름)을 돌려준다. 0으로 치지 않는다 — 합계가 조용히 작아지는 것을 막는다.
키트는 이름이 정확히 같은 단가만 찾으므로, 날짜 꼬리표 같은 변형 이름은 ``canonical_model`` 로 맞춘 뒤 넘긴다.
"""

from __future__ import annotations

from collections.abc import Mapping
from decimal import Decimal

from sandcorp_kit.usage import pricing as kit_pricing
from sandcorp_kit.usage.conf import usage_settings
from sandcorp_kit.usage.values import Usage

_PROVIDER_PREFIXES = ("anthropic.", "openai.")


def table() -> Mapping[str, object]:
    return usage_settings().get("PRICES", {})


def canonical_model(name: str | None) -> str | None:
    """공급자가 돌려준 모델 이름 → 단가 표의 이름. 표에 없으면 None(= 단가 모름).

    맞추는 순서: 소문자로 → 공급자 앞머리(``anthropic/``, ``openai/``, ``anthropic.``)와 ``@날짜`` 꼬리 떼기 →
    표와 정확히 같은 이름 → 가장 긴 앞부분 이름(``-20251001``, ``-2024-07-18`` 같은 꼬리표).
    사용량 기록·비용 계산·일일 대조가 이 함수 하나를 같이 쓴다.
    """
    key = (name or "").strip().lower()
    if not key:
        return None
    key = key.rsplit("/", 1)[-1].split("@", 1)[0]
    for prefix in _PROVIDER_PREFIXES:
        if key.startswith(prefix):
            key = key[len(prefix):]
    prices = table()
    if key in prices:
        return key
    prefixes = [known for known in prices if key.startswith(known + "-")]
    return max(prefixes, key=len) if prefixes else None


def cost_usd(model: str, input_tokens: int, output_tokens: int) -> Decimal | None:
    """토큰 수 → USD(소수 6자리, 키트와 같은 올림). 단가 표에 없는 모델이면 None."""
    canonical = canonical_model(model)
    if canonical is None:
        return None
    unit = kit_pricing.price(canonical)
    return None if unit is None else kit_pricing.cost(unit, Usage(input_tokens, output_tokens))


def is_priced(model: str) -> bool:
    """단가 표에 있는 모델인가(모르면 「단가 모름」)."""
    return canonical_model(model) is not None
