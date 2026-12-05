"""``model_prices.toml`` → 키트 ``USAGE["PRICES"]`` 모양(설정이 부른다 — Django 를 import 하지 않는다)."""

import tomllib
from pathlib import Path

TABLE_PATH = Path(__file__).with_name("model_prices.toml")


def load_prices() -> dict[str, dict[str, str]]:
    """``{모델: {"input", "output"}}`` — USD / 100만 토큰. 값 검사는 키트(``kit_usage.E005``)."""
    rows = tomllib.loads(TABLE_PATH.read_text(encoding="utf-8"))["model"]
    return {r["model"]: {"input": r["input_per_mtok"], "output": r["output_per_mtok"]} for r in rows}
