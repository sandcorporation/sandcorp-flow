"""승인 필요를 켠 뒤 관리자가 줄어든 막다른 길(#627, #610 의 남은 것).

줄이는 것은 막지 않고 응답에 「승인할 관리자 부족」 상태를 싣는다. 마지막 관리자는 설정을 끄고 다시 배포한다.
켜기와 줄이기(강등·비활성화·탈퇴)는 같은 조직 잠금 아래라 겹쳐도 한쪽이 끝난 뒤의 값으로 판정한다.
"""

from __future__ import annotations

import json

import pytest
from django.db.models.signals import pre_delete, pre_save
from django.test import Client

from apps.flows import services
from apps.flows.models import DeployRequest
from apps.tenants import members
from apps.tenants.merge import merge_auth_user
from apps.tenants.models import Membership, TenantConfig
from tests.race_helpers import Checkpoint, Worker, wait_blocked_or_done
from tests.shared.test_flow_services import SIMPLE, make_flow
from tests.utils import make_membership, member_token


def _auth(membership):
    return {"HTTP_AUTHORIZATION": f"Bearer {member_token(membership)}"}


def _send(client, method, url, membership, body):
    return getattr(client, method)(url, data=json.dumps(body), content_type="application/json", **_auth(membership))


def _decrease(how: str, member: Membership) -> None:
    if how == "demote":
        members.change_member_role(member, Membership.ROLE_MEMBER)
    elif how == "deactivate":
        members.deactivate_member(member)
    elif how == "merge":  # 두 계정이 같은 조직의 관리자 — 합치면 멤버십이 하나가 된다
        keeper = Membership.objects.filter(tenant_id=member.tenant_id).exclude(pk=member.pk).get()
        merge_auth_user(member.user.iss, member.user.sub, keeper.user.sub)
    else:  # 탈퇴
        members.forget_user(member.user.iss, member.user.sub)


def _pending(tenant, requester_id):
    TenantConfig.objects.filter(tenant=tenant).update(deploy_requires_approval=True)
    flow = make_flow(tenant, SIMPLE, name="상담")
    services.save_version(tenant.id, flow.id)
    request = services.submit_deploy(tenant.id, flow.id, 1, requested_by_id=requester_id).request
    assert request is not None
    return flow, request


def _shortage(client, viewer, flow) -> tuple[bool, bool, bool]:
    """(설정, 배포 요청 목록, 흐름 상세의 대기 요청) 세 응답의 부족 상태."""
    config = client.get("/api/tenant/config/", **_auth(viewer)).json()
    [row] = client.get("/api/tenant/deploy-requests/?status=pending", **_auth(viewer)).json()
    detail = client.get(f"/api/tenant/flows/{flow.id}/", **_auth(viewer)).json()
    return config["deploy_approver_shortage"], row["approver_shortage"], detail["pending_request"]["approver_shortage"]


@pytest.mark.parametrize("how", ["demote", "deactivate", "withdraw", "merge"])
@pytest.mark.django_db
def test_dropping_to_one_admin_reports_the_shortage(client, tenant_with_key, how):
    tenant, _ = tenant_with_key
    me = make_membership(tenant, "admin")
    other = make_membership(tenant, "admin")
    flow, _ = _pending(tenant, me.user_id)
    assert _shortage(client, me, flow) == (False, False, False)

    _decrease(how, other)

    assert _shortage(client, me, flow) == (True, True, True)


@pytest.mark.django_db
def test_request_someone_else_can_still_approve_is_not_short(client, tenant_with_key):
    """남은 한 명이 요청자가 아니면 그 요청은 승인할 수 있다. 설정은 여전히 부족(다음 요청이 막힌다)."""
    tenant, _ = tenant_with_key
    me = make_membership(tenant, "admin")
    requester = make_membership(tenant, "admin")
    flow, _ = _pending(tenant, requester.user_id)

    members.change_member_role(requester, Membership.ROLE_MEMBER)

    assert _shortage(client, me, flow) == (True, False, False)


@pytest.mark.django_db
def test_request_without_a_person_can_be_approved_by_the_only_admin(client, tenant_with_key):
    tenant, _ = tenant_with_key
    me = make_membership(tenant, "admin")
    flow, _ = _pending(tenant, None)  # TENANT_KEY 로 올린 요청

    assert _shortage(client, me, flow)[1:] == (False, False)


@pytest.mark.django_db
def test_last_admin_turns_approval_off_and_deploys_again(client, tenant_with_key):
    """끄기 → 다시 배포. 막혀 있던 대기 요청은 대체돼 「승인 대기」가 남지 않고, 그 전까지 본인 승인은 여전히 막힌다."""
    tenant, _ = tenant_with_key
    me = make_membership(tenant, "admin")
    other = make_membership(tenant, "admin")
    flow, request = _pending(tenant, me.user_id)
    members.deactivate_member(other)
    base = f"/api/tenant/flows/{flow.id}/"

    self_approve = _send(client, "post", f"/api/tenant/deploy-requests/{request.id}/approve/", me, {})
    off = _send(client, "patch", "/api/tenant/config/", me, {"deploy_requires_approval": False})
    deployed = _send(client, "post", f"{base}deploy/", me, {"version": 1})

    assert self_approve.status_code == 403
    assert off.status_code == 200 and off.json()["deploy_approver_shortage"] is False
    assert deployed.status_code == 200 and deployed.json()["deployed"] is True
    assert deployed.json()["flow"]["has_pending_request"] is False
    request.refresh_from_db()
    assert request.status == DeployRequest.SUPERSEDED
    assert client.get(base, **_auth(me)).json()["pending_request"] is None


def _enable_over_http(tenant, admin) -> int:
    return _send(Client(raise_request_exception=False), "patch", "/api/tenant/config/", admin, {"deploy_requires_approval": True}).status_code


def _enable_over_mcp(tenant, admin) -> int:
    from apps.mcp.registry import ToolError
    from apps.mcp.tools.settings_writes import _apply

    try:
        _apply(tenant, {"deploy_requires_approval": True})
    except ToolError:
        return 409
    return 200


@pytest.mark.parametrize("enable", [_enable_over_http, _enable_over_mcp], ids=["http", "mcp"])
@pytest.mark.parametrize("how", ["demote", "deactivate", "withdraw", "merge"])
@pytest.mark.django_db(transaction=True)
def test_enabling_waits_for_an_admin_decrease_in_flight(tenant_with_key, how, enable):
    """줄이는 중(아직 커밋 전)에 켜면, 켜기는 기다렸다가 줄어든 뒤의 수를 보고 거절한다."""
    tenant, _ = tenant_with_key
    me = make_membership(tenant, "admin")
    other = make_membership(tenant, "admin")
    cp = Checkpoint()
    signal = pre_delete if how in ("withdraw", "merge") else pre_save
    signal.connect(lambda sender, instance, **kw: cp.reach(), sender=Membership, dispatch_uid="race-627", weak=False)
    try:
        decreasing = Worker(lambda: _decrease(how, other)).start()
        cp.wait_reached()
        enabling = Worker(lambda: enable(tenant, me)).start()
        wait_blocked_or_done(enabling)
        cp.release()
        decreasing.join()
        status = enabling.join()
    finally:
        signal.disconnect(sender=Membership, dispatch_uid="race-627")

    assert status == 409
    assert TenantConfig.objects.get(tenant=tenant).deploy_requires_approval is False
