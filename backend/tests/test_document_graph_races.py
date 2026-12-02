"""문서 이름 변경·삭제와 지식그래프의 남은 경쟁(#458, #404 남김).

① 레이블을 바꾸면 옛 레이블의 대표 Mention 이 남지 않는다.
② 동시 PATCH 둘의 재시드가 저장과 같은 순서로 끝난다(최종 레이블 = 그래프 대표 Entity).
③ 그래프 쓰기 도중 문서 삭제가 겹쳐도 고아 그래프가 남지 않는다.
④ 실패한 문서의 이름만 바꿔도 error_message 가 남는다.
"""
from __future__ import annotations

import json
import os
import threading

import pytest
from django.conf import settings
from django.test import Client

from apps.rag.graph_ingester import GraphExtraction
from apps.rag.graph_store import GraphStore
from apps.rag.models import Document
from apps.rag.tasks import ingest_document
from tests.race_helpers import Checkpoint, Worker, wait_blocked_or_done
from tests.utils import make_membership, member_token

TEXT = "상담창에서 남기면 접수됩니다. 영업일 기준 1일 이내 회신합니다."
EXTRACTION = GraphExtraction(
    entities=[{"name": "상담창", "type": "x", "description": "창"}, {"name": "문의 접수", "type": "x", "description": "접수"}],
    relations=[{"source": "상담창", "target": "문의 접수", "description": "접수한다"}],
)


def _admin_token(tenant) -> str:
    return member_token(make_membership(tenant, "admin", name="관리자"))


def _document(tenant, name="before.txt") -> Document:
    doc = Document.objects.create(tenant_id=tenant.id, name=name, mime_type="text/plain")
    media = os.path.join(settings.MEDIA_ROOT, "documents")
    os.makedirs(media, exist_ok=True)
    with open(os.path.join(media, str(doc.id)), "w", encoding="utf-8") as f:
        f.write(TEXT)
    return doc


def _ingest(doc: Document, tenant) -> None:
    ingest_document.apply(args=(str(doc.id), str(tenant.id), "text/plain"), throw=True)


def _rename(token: str, doc_id: object, name: str):
    return Client(raise_request_exception=False).patch(
        f"/api/tenant/documents/{doc_id}", data=json.dumps({"name": name}), content_type="application/json",
        HTTP_AUTHORIZATION=f"Bearer {token}",
    )


def _label_mentions(tenant) -> list[dict]:
    return [m for m in GraphStore(str(tenant.id)).query_mentions() if m["entity_type"] == "document"]


# ── ① 옛 레이블의 Mention ────────────────────────────────────────────────────


@pytest.mark.django_db
def test_rename_leaves_no_mention_for_the_old_label(tenant_with_key, fake_chat_llm):
    tenant, _ = tenant_with_key
    fake_chat_llm.extraction = EXTRACTION
    doc = _document(tenant)
    _ingest(doc, tenant)
    old_id, new_id = f"{doc.id}:before.txt", f"{doc.id}:after.txt"
    assert [m["mention_id"] for m in _label_mentions(tenant)] == [old_id]

    assert _rename(_admin_token(tenant), doc.id, "after.txt").status_code == 200

    gs = GraphStore(str(tenant.id))
    assert [m["mention_id"] for m in _label_mentions(tenant)] == [new_id]  # 옛 레이블 Mention 없음
    relations = gs.query_mention_relations()
    assert {r["source"] for r in relations if r["target"] == f"{doc.id}:상담창"} == {new_id}  # 엣지는 새 대표로 옮겨졌다
    assert all(old_id not in (r["source"], r["target"]) for r in relations)
    assert gs.get_freshness() == "stale"


# ── ② 동시 PATCH 의 재시드 순서 ───────────────────────────────────────────────


@pytest.mark.django_db(transaction=True)
def test_concurrent_renames_leave_graph_label_equal_to_final_name(tenant_with_key, fake_chat_llm, monkeypatch):
    tenant, _ = tenant_with_key
    fake_chat_llm.extraction = EXTRACTION
    doc = _document(tenant)
    _ingest(doc, tenant)
    token = _admin_token(tenant)

    first_thread = threading.local()
    after_first_save = Checkpoint()
    real = GraphStore.reseed_document_label

    def reseed(self, document_id, new_label):
        if getattr(first_thread, "mine", False):
            after_first_save.reach()  # 첫 PATCH 는 이름을 저장한 뒤 재시드 직전에 멈춘다
        return real(self, document_id, new_label)

    monkeypatch.setattr(GraphStore, "reseed_document_label", reseed)

    def first():
        first_thread.mine = True
        return _rename(token, doc.id, "첫째.txt")

    a = Worker(first).start()
    after_first_save.wait_reached()
    b = Worker(lambda: _rename(token, doc.id, "둘째.txt")).start()
    wait_blocked_or_done(b)  # 잠금이 있으면 둘째는 첫째를 기다리고, 없으면 끝까지 달린다
    after_first_save.release()

    assert (a.join().status_code, b.join().status_code) == (200, 200)
    final = Document.objects.get(pk=doc.pk).name
    assert [m["name"] for m in _label_mentions(tenant)] == [final]


# ── ③ 그래프 쓰기 ↔ 문서 삭제 ──────────────────────────────────────────────────


@pytest.mark.django_db(transaction=True)
def test_delete_overlapping_graph_write_leaves_no_orphan_graph(tenant_with_key, fake_chat_llm, monkeypatch):
    from apps.rag import services

    tenant, _ = tenant_with_key
    doc = _document(tenant)
    in_extraction = Checkpoint()
    graph_cleared = Checkpoint()

    def extract(provider, messages, schema):
        in_extraction.reach()  # 처리 태스크가 추출 호출 중(그래프 쓰기 전)
        fake_chat_llm.extraction = EXTRACTION
        return fake_chat_llm.complete_structured(provider, messages, schema)

    monkeypatch.setattr("apps.agent.llm.complete_structured", extract)

    deleting = threading.local()
    real = GraphStore.delete_document

    def delete_then_wait(self, document_id):
        real(self, document_id)
        if getattr(deleting, "mine", False):
            graph_cleared.reach()  # 삭제가 그래프를 지운 뒤, 문서 행을 지우기 전

    monkeypatch.setattr(GraphStore, "delete_document", delete_then_wait)

    def ingest():
        return _ingest(doc, tenant)

    def delete():
        deleting.mine = True
        services.delete_document(Document.objects.get(pk=doc.pk))

    writing = Worker(ingest).start()
    in_extraction.wait_reached()
    deleter = Worker(delete).start()
    graph_cleared.wait_reached()
    in_extraction.release()  # 이제 처리 태스크가 그래프를 쓰려 한다
    wait_blocked_or_done(writing)  # 잠금이 있으면 삭제가 끝나길 기다리고, 없으면 지운 그래프 위에 쓴다
    graph_cleared.release()

    writing.join()
    deleter.join()
    gs = GraphStore(str(tenant.id))
    assert not Document.objects.filter(pk=doc.pk).exists()
    assert gs.query_mentions() == []
    assert gs.all_text_units() == []
    assert gs.query_mention_relations() == []


# ── ④ 실패 이유 ───────────────────────────────────────────────────────────────


@pytest.mark.django_db
def test_rename_keeps_error_message_of_failed_document(tenant_with_key):
    tenant, _ = tenant_with_key
    doc = Document.objects.create(
        tenant_id=tenant.id, name="before.txt", mime_type="text/plain",
        status=Document.STATUS_FAILED, error_message="추출 실패: boom",
    )

    resp = _rename(_admin_token(tenant), doc.id, "after.txt")

    assert resp.status_code == 200
    assert resp.json()["error_message"] == "추출 실패: boom"
    doc.refresh_from_db()
    assert (doc.name, doc.status, doc.error_message) == ("after.txt", Document.STATUS_FAILED, "추출 실패: boom")
