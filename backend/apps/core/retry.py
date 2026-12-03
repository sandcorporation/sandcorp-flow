"""429 응답의 「기다릴 시간」 — ``Retry-After`` 헤더(초)와 본문 문구를 한 곳에서 만든다(#460)."""
import math


def format_wait(seconds: int) -> str:
    """사람이 읽는 기다릴 시간: 1분 미만은 초, 1시간 미만은 분, 그 이상은 시간(올림)."""
    seconds = max(1, int(seconds))
    if seconds < 60:
        return f"{seconds}초"
    if seconds < 3600:
        return f"{math.ceil(seconds / 60)}분"
    return f"{math.ceil(seconds / 3600)}시간"


def format_wait_approx(seconds: int) -> str:
    """하루 한도처럼 긴 기다림: 「약 N시간 M분」(1시간 미만은 「약 M분」, 1분 미만은 「약 1분」)."""
    minutes = max(1, math.ceil(int(seconds) / 60))
    hours, minutes = divmod(minutes, 60)
    if hours == 0:
        return f"약 {minutes}분"
    return f"약 {hours}시간 {minutes}분" if minutes else f"약 {hours}시간"


def retry_message(seconds: int, prefix: str = "") -> str:
    """「(앞 문장) N초 뒤에 다시 시도해 주세요.」"""
    return f"{prefix} {format_wait(seconds)} 뒤에 다시 시도해 주세요.".strip()


def key_ttl(redis_client, key: str, default: int) -> int:
    """레이트리밋 키가 풀리기까지 남은 초(없거나 만료 표시가 없으면 ``default``). 1 이상."""
    ttl = redis_client.ttl(key)
    return int(ttl) if isinstance(ttl, int) and ttl > 0 else max(1, default)
