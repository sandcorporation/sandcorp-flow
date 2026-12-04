"""문서 처리와 레이블 수정이 겹칠 때 서로의 칸을 되돌리지 않는다(#399).

겹치는 순서는 스레드 없이 만든다: 작업 함수가 문서를 읽은 뒤 외부 경계(OCR·추출 LLM Fake, 가져올 웹 서버)에서,
또는 API가 문서를 읽고 저장하기 직전(Django ``pre_save``)에 다른 쪽의 쓰기를 끼워 넣는다.
"""
from collections.abc import Callable, Iterator
from contextlib import contextmanager

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db.models.signals import pre_save

from apps.rag.graph_store import GraphStore
from apps.rag.models import Document

OLD = "before.png"
NEW = "ZX900PRO 매뉴얼"
OCR_TEXT = "The unit offers ten assignable footswitches and two expression pedals."


def _auth(token: str) -> dict[str, str]:
    return {"HTTP_AUTHORIZATION": f"Bearer {token}"}


def _rename_via_api(client, token: str, doc_id: object) -> None:
    resp = client.patch(
        f"/api/tenant/documents/{doc_id}", {"name": NEW}, content_type="application/json", **_auth(token)
    )
    assert resp.status_code == 200, resp.content


def _upload_image(client, token: str) -> str:
    uploaded = SimpleUploadedFile(OLD, b"\x89PNG fake image", content_type="image/png")
    resp = client.post("/api/tenant/documents/", {"file": uploaded}, **_auth(token))
    assert resp.status_code == 201, resp.content
    return resp.json()["id"]


def _during_ocr(monkeypatch, action: Callable[[Document], None]) -> None:
    """작업 함수가 문서를 읽은 뒤인 OCR 호출 안에서 ``action``을 실행한다."""

    def transcribe(provider, image_bytes: bytes, mime_type: str = "image/png") -> str:
        action(Document.objects.get())
        return OCR_TEXT

    monkeypatch.setattr("apps.agent.llm.transcribe_image", transcribe)


@contextmanager
def _before_next_document_save(action: Callable[[Document], None]) -> Iterator[None]:
    """다음 ``Document.save``가 DB에 쓰기 직전(=객체를 읽은 뒤)에 ``action``을 한 번 실행한다."""
    fired: list[bool] = []

    def receiver(sender, instance: Document, **kwargs: object) -> None:
        if not fired:
            fired.append(True)
            action(instance)

    pre_save.connect(receiver, sender=Document)
    try:
        yield
    finally:
        pre_save.disconnect(receiver, sender=Document)
    assert fired


def _assert_graph_label(tenant_id: object, doc_id: str) -> None:
    gs = GraphStore(str(tenant_id))
    labels = {m["name"] for m in gs.query_mentions() if m["entity_type"] == "document"}
    assert labels == {NEW}
    label_id = f"{doc_id}:{NEW}"
    assert label_id in {e["mention_id"] for e in gs.mention_embeddings()}
    assert {r["source"] for r in gs.query_mention_relations() if r["target"].endswith(":FOOTSWITCH")} == {label_id}


@pytest.mark.django_db
def test_label_changed_during_ocr_survives_completion(
    client, tenant_admin_token, tenant_with_key, vision_ocr, monkeypatch
):
    tenant, _ = tenant_with_key
    _during_ocr(monkeypatch, lambda doc: _rename_via_api(client, tenant_admin_token, doc.id))

    doc_id = _upload_image(client, tenant_admin_token)

    doc = Document.objects.get(id=doc_id)
    assert (doc.status, doc.name) == (Document.STATUS_READY, NEW), doc.error_message
    _assert_graph_label(tenant.id, doc_id)


@pytest.mark.django_db
def test_label_changed_during_extraction_reaches_graph(
    client, tenant_admin_token, tenant_with_key, vision_ocr, fake_chat_llm, monkeypatch
):
    """그래프에 넘긴 레이블이 이미 낡은 뒤(추출 LLM 호출 중)에 바꿔도 그래프는 저장 시점의 레이블을 쓴다."""
    tenant, _ = tenant_with_key
    vision_ocr.text = OCR_TEXT

    def extract(provider, messages, schema):
        _rename_via_api(client, tenant_admin_token, Document.objects.get().id)
        return fake_chat_llm.complete_structured(provider, messages, schema)

    monkeypatch.setattr("apps.agent.llm.complete_structured", extract)

    doc_id = _upload_image(client, tenant_admin_token)

    assert Document.objects.get(id=doc_id).name == NEW
    _assert_graph_label(tenant.id, doc_id)


@pytest.mark.django_db
def test_label_changed_during_ocr_survives_failure(
    client, tenant_admin_token, tenant_with_key, vision_ocr, monkeypatch
):
    def rename_then_fail(doc: Document) -> None:
        _rename_via_api(client, tenant_admin_token, doc.id)
        raise RuntimeError("ocr boom")

    _during_ocr(monkeypatch, rename_then_fail)

    _upload_image(client, tenant_admin_token)

    doc = Document.objects.get()
    assert (doc.status, doc.name, doc.error_message) == (Document.STATUS_FAILED, NEW, "ocr boom")


@pytest.mark.django_db
def test_document_deleted_during_ocr_stays_deleted(
    client, tenant_admin_token, tenant_with_key, vision_ocr, monkeypatch
):
    tenant, _ = tenant_with_key

    def delete(doc: Document) -> None:
        resp = client.delete(f"/api/tenant/documents/{doc.id}", **_auth(tenant_admin_token))
        assert resp.status_code == 204

    _during_ocr(monkeypatch, delete)

    doc_id = _upload_image(client, tenant_admin_token)

    assert not Document.objects.filter(id=doc_id).exists()
    gs = GraphStore(str(tenant.id))
    assert gs.query_mentions() == []
    assert gs.query_text_units(doc_id) == []


@pytest.mark.django_db
def test_label_patch_read_before_completion_keeps_status(client, tenant_admin_token, tenant_with_key):
    """레이블 수정이 processing 상태의 문서를 읽은 뒤 처리가 끝나도, 저장이 상태를 되돌리지 않는다."""
    tenant, _ = tenant_with_key
    doc = Document.objects.create(
        tenant_id=tenant.id, name=OLD, mime_type="text/plain", status=Document.STATUS_PROCESSING
    )

    def finish(_instance: Document) -> None:
        Document.objects.filter(id=doc.id).update(status=Document.STATUS_READY)

    with _before_next_document_save(finish):
        _rename_via_api(client, tenant_admin_token, doc.id)

    doc.refresh_from_db()
    assert (doc.status, doc.name) == (Document.STATUS_READY, NEW)


@pytest.mark.django_db
def test_refetch_keeps_label_changed_after_read(client, tenant_admin_token, tenant_with_key, monkeypatch):
    tenant, _ = tenant_with_key
    doc = Document.objects.create(
        tenant_id=tenant.id, name=OLD, mime_type="text/html",
        source_type=Document.SOURCE_URL, source_url="http://docs.example.com/faq",
    )
    queued: list[tuple[str, ...]] = []  # 브로커 경계 — 작업은 돌리지 않고 refetch의 저장만 본다
    monkeypatch.setattr("apps.rag.tasks.ingest_document.delay", lambda *args: queued.append(args))

    def rename(_instance: Document) -> None:
        Document.objects.filter(id=doc.id).update(name=NEW)

    with _before_next_document_save(rename):
        resp = client.post(f"/api/tenant/documents/{doc.id}/refetch", **_auth(tenant_admin_token))

    assert resp.status_code == 200
    doc.refresh_from_db()
    assert (doc.status, doc.name) == (Document.STATUS_PENDING, NEW)
    assert len(queued) == 1


@pytest.mark.django_db(transaction=True)  # 웹 서버 스레드의 쓰기와 작업 함수가 서로의 커밋을 봐야 한다
def test_label_changed_during_fetch_wins_over_page_title(client, tenant_admin_token, tenant_with_key):
    """URL 문서를 가져오는 동안 바꾼 레이블을 페이지 title이 덮지 않는다.

    작업 함수는 응답을 기다리며 멈춰 있으므로, 웹 서버가 응답 전에 하는 쓰기의 순서는 정해져 있다.
    """
    from django.db import connection

    from tests.by_app.rag.test_web_ingester import _serve_html

    def rename() -> None:
        try:
            Document.objects.update(name=NEW)
        finally:
            connection.close()

    html = "<html><head><title>환불 FAQ</title></head><body><main><p>구매 후 30일 이내 환불.</p></main></body></html>"
    base, server = _serve_html(html, before_response=rename)
    try:
        resp = client.post(
            "/api/tenant/documents/url", {"urls": [f"{base}/faq"]},
            content_type="application/json", **_auth(tenant_admin_token),
        )
    finally:
        server.shutdown()

    assert resp.status_code == 201
    doc = Document.objects.get(id=resp.json()[0]["id"])
    assert (doc.status, doc.name) == (Document.STATUS_READY, NEW), doc.error_message
