"""오류로 멈춘 시험 대화는 무료 대화 몫에서 빼지 않는다(#599) — 답이 하나도 나가지 않았다. 실제 DB·흐름 서비스, 모델만 Fake."""
from __future__ import annotations

import asyncio

import pytest
from asgiref.sync import sync_to_async as adb

from tests.shared.test_trial_quota import _remaining, _set_remaining, prod_platform  # noqa: F401 — 픽스처


async def _flow_in_trial(tenant, remaining: int = 194):
    from tests.shared.test_flow_services import make_flow

    await adb(_set_remaining)(tenant, remaining)
    return await adb(make_flow)(tenant)


@pytest.mark.django_db(transaction=True)
async def test_a_turn_that_stopped_on_an_error_costs_no_free_turn(tenant_with_key, prod_platform, fake_chat_llm):
    from apps.flows import services

    tenant, _ = tenant_with_key
    flow = await _flow_in_trial(tenant)
    fake_chat_llm.raises = RuntimeError("upstream 502")

    with pytest.raises(RuntimeError):
        await services.run_test_turn(tenant.id, flow.id, "안녕")

    assert await adb(_remaining)(tenant) == 194


@pytest.mark.django_db(transaction=True)
async def test_a_turn_that_answered_still_costs_one(tenant_with_key, prod_platform, fake_chat_llm):
    from apps.flows import services

    tenant, _ = tenant_with_key
    flow = await _flow_in_trial(tenant)

    result = await services.run_test_turn(tenant.id, flow.id, "안녕")

    assert result.ran and await adb(_remaining)(tenant) == 193


@pytest.mark.django_db(transaction=True)
async def test_the_same_turn_failing_twice_is_refunded_once(tenant_with_key, prod_platform, fake_chat_llm):
    from apps.flows import services

    tenant, _ = tenant_with_key
    flow = await _flow_in_trial(tenant)
    prepared = await services.begin_test_turn(tenant.id, flow.id, "안녕")
    assert isinstance(prepared, services.PreparedTestTurn) and await adb(_remaining)(tenant) == 193
    fake_chat_llm.raises = RuntimeError("upstream 502")

    for _ in range(2):
        with pytest.raises(RuntimeError):
            await services.finish_test_turn(prepared)

    assert await adb(_remaining)(tenant) == 194  # 193 + 1 — 두 번 돌려주지 않는다


@pytest.mark.django_db(transaction=True)
async def test_an_error_on_a_tenant_with_its_own_key_changes_nothing(tenant_with_key, prod_platform, fake_chat_llm):
    """자기 키(BYOK) 조직은 차감이 없으니 환불도 없다."""
    from apps.flows import services
    from tests.shared.test_trial_quota import _byok

    tenant, _ = tenant_with_key
    flow = await _flow_in_trial(tenant)
    await adb(_byok)(tenant)
    fake_chat_llm.raises = RuntimeError("upstream 502")

    with pytest.raises(RuntimeError):
        await services.run_test_turn(tenant.id, flow.id, "안녕")

    assert await adb(_remaining)(tenant) == 194


def _drop_own_key(tenant):
    from apps.tenants.models import TenantConfig

    TenantConfig.objects.filter(tenant=tenant).update(llm_provider_type="")


async def _fail(prepared, fake_chat_llm):
    from apps.flows import services

    fake_chat_llm.raises = RuntimeError("upstream 502")
    with pytest.raises(RuntimeError):
        await services.finish_test_turn(prepared)


@pytest.mark.django_db(transaction=True)
async def test_a_charged_turn_is_refunded_even_if_an_own_key_was_added_meanwhile(tenant_with_key, prod_platform, fake_chat_llm):
    """환불은 실패 때의 설정이 아니라 시작 때 실제로 뺐는지에 달려 있다(#628)."""
    from apps.flows import services
    from tests.shared.test_trial_quota import _byok

    tenant, _ = tenant_with_key
    flow = await _flow_in_trial(tenant)
    prepared = await services.begin_test_turn(tenant.id, flow.id, "안녕")
    assert await adb(_remaining)(tenant) == 193
    await adb(_byok)(tenant)

    await _fail(prepared, fake_chat_llm)

    assert await adb(_remaining)(tenant) == 194


@pytest.mark.django_db(transaction=True)
async def test_an_uncharged_turn_adds_nothing_even_if_the_own_key_was_removed_meanwhile(tenant_with_key, prod_platform, fake_chat_llm):
    from apps.flows import services
    from tests.shared.test_trial_quota import _byok

    tenant, _ = tenant_with_key
    flow = await _flow_in_trial(tenant)
    await adb(_byok)(tenant)
    prepared = await services.begin_test_turn(tenant.id, flow.id, "안녕")
    await adb(_drop_own_key)(tenant)

    await _fail(prepared, fake_chat_llm)

    assert await adb(_remaining)(tenant) == 194


@pytest.mark.django_db(transaction=True)
async def test_turns_failing_at_the_same_time_are_each_refunded(tenant_with_key, prod_platform, fake_chat_llm):
    from apps.flows import services

    tenant, _ = tenant_with_key
    flow = await _flow_in_trial(tenant)
    turns = [await services.begin_test_turn(tenant.id, flow.id, "안녕") for _ in range(3)]
    assert await adb(_remaining)(tenant) == 191

    await asyncio.gather(*(_fail(turn, fake_chat_llm) for turn in turns))

    assert await adb(_remaining)(tenant) == 194
