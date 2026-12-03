"""e2e 시드는 조직을 slug 로 찾는다(이름은 더는 유일하지 않다 — #402)·체험 도서관은 동시에 처음 불려도 하나다(#461)."""
from __future__ import annotations

import pytest
from django.core.management import call_command

from tests.race_helpers import Rendezvous, run_together


@pytest.mark.django_db
def test_seed_e2e_member_finds_the_tenant_by_slug_not_by_name(tmp_path):
    from apps.tenants.models import Membership, Tenant

    existing = Tenant.objects.create_with_key(name="원래 이름", raw_key="k" * 40)
    existing.slug = "e2e-customer"
    existing.save(update_fields=["slug"])
    # 같은 이름의 다른 조직이 있어도(이름은 겹칠 수 있다) 헷갈리지 않는다.
    Tenant.objects.create_with_key(name="E2E 고객사", raw_key="j" * 40)
    before = Tenant.objects.count()
    token_file = tmp_path / "token"

    call_command("seed_e2e_member", "--tenant-name", "E2E 고객사", "--token-file", str(token_file))

    assert Tenant.objects.count() == before  # slug 로 찾았으니 새 조직을 만들지 않는다
    assert Membership.objects.get().tenant_id == existing.id and token_file.read_text()


@pytest.mark.django_db
def test_seed_e2e_member_creates_the_tenant_with_the_slug_once(tmp_path):
    from apps.tenants.models import Tenant

    for _ in range(2):
        call_command("seed_e2e_member", "--token-file", str(tmp_path / "token"))

    tenants = Tenant.objects.filter(slug="e2e-customer")
    assert tenants.count() == 1 and tenants.get().name == "E2E 고객사"


@pytest.mark.django_db(transaction=True)
def test_ensure_library_called_twice_at_once_makes_one_library():
    from django.db.models.signals import pre_save

    from apps.tenants import try_tenant
    from apps.tenants.models import Tenant

    meet = Rendezvous(2)
    pre_save.connect(lambda sender, instance, **kw: meet.arrive(), sender=Tenant, dispatch_uid="race-461-library", weak=False)
    try:
        workers = run_together(try_tenant.ensure_library, try_tenant.ensure_library)
    finally:
        pre_save.disconnect(sender=Tenant, dispatch_uid="race-461-library")

    assert all(w.error is None for w in workers), [w.error for w in workers]
    assert workers[0].result == workers[1].result
    assert Tenant.objects.filter(kind=try_tenant.KIND_TRY_LIBRARY).count() == 1
