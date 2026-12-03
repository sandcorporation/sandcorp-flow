"""판단 기록의 지식 검색 근거(#533) — 어느 문서의 어느 조각을 찾았는지, 건수는 엔티티와 관계를 나눠 센다.

문서(Document)와 그래프(GraphStore)는 실제 객체, LLM·임베딩은 결정적 Fake(conftest)다.
"""
from __future__ import annotations

import pytest
from asgiref.sync import sync_to_async

adb = sync_to_async


def _kb_graph(top_k: int = 4) -> dict:
    def node(node_id: str, kind: str, n: int, config: dict | None = None) -> dict:
        return {"id": node_id, "kind": kind, "code": f"N-{n:02d}", "name": node_id, "position": {"x": 0, "y": 0},
                "config": config or {}}

    return {"nodes": [node("start", "start", 1), node("kb", "knowledge_search", 2, {"top_k": top_k}),
                      node("answer", "ai_answer", 3)],
            "edges": [{"from": "start", "to": "kb"}, {"from": "kb", "to": "answer"}]}


def _two_documents(tenant) -> None:
    """문서 둘(환불·배송), 문서마다 엔티티 하나, 환불 문서의 엔티티에는 관계 하나가 딸린다."""
    from apps.rag.graph_store import GraphStore
    from apps.rag.ingesters import get_embeddings
    from apps.rag.models import Document

    refund = Document.objects.create(tenant_id=tenant.id, name="환불 안내.txt", mime_type="text/plain",
                                     status=Document.STATUS_READY)
    shipping = Document.objects.create(tenant_id=tenant.id, name="배송 안내.txt", mime_type="text/plain",
                                       status=Document.STATUS_READY)
    gs = GraphStore(str(tenant.id))
    gs.ensure_mention_vector_index()

    def put(doc, name: str, kind: str, description: str) -> str:
        mid = f"{doc.id}:{name}"
        gs.upsert_mention(mid, name, kind, description, source_document_id=str(doc.id),
                          embedding=get_embeddings([f"{name}: {description}"])[0])
        return mid

    refund_window = put(refund, "환불 기한", "policy", "수령 후 7일 안에 환불을 신청할 수 있다. " + "상세 안내 " * 20)
    refund_fee = put(refund, "반품 배송비", "policy", "단순 변심은 고객이 부담한다")
    put(shipping, "배송 기간", "policy", "결제 후 영업일 기준 2~3일")
    gs.upsert_mention_relation(refund_window, refund_fee, "함께 안내", str(refund.id))


@pytest.mark.django_db(transaction=True)
async def test_knowledge_search_record_names_the_documents_it_found(tenant_with_key, fake_chat_llm):
    from apps.flows import services

    tenant, _ = tenant_with_key
    await adb(_two_documents)(tenant)
    flow = await adb(services.create_flow)(tenant.id, "FAQ", _kb_graph())

    result = await services.run_test_turn(tenant.id, flow.id, "환불 기한 반품 배송비 배송 기간이 궁금해요")

    search = next(t for t in result.trace if t["kind"] == "knowledge_search")
    output = search["record"]["output"]
    found = output["found"]
    assert {f["document"] for f in found} == {"환불 안내.txt", "배송 안내.txt"}  # 문서 이름이 든다
    refund_row = next(f for f in found if f["text"].startswith("환불 기한"))
    assert refund_row["document"] == "환불 안내.txt"
    assert len(refund_row["text"]) <= 40  # 조각 앞 40자
    assert output["entities"] == len(found) == 3 and output["relations"] == 1  # 엔티티와 관계를 나눠 센다
    assert output["chunks"] == output["entities"] + output["relations"]  # 상위 N건보다 많아 보이던 까닭
    assert search["record"]["reason"] == "찾은 지식 3건(이어진 관계 1건 포함)"
    # 근거마다 순위·출처·점수(#567) — rank 는 모델에 건넨 순서, 의미 검색 순위·유사도는 검색이 낸 값
    assert [f["rank"] for f in found] == [1, 2, 3]
    assert all(f["sources"] == ["vector"] for f in found)  # 질문 문장 전체는 어느 이름·설명에도 들어 있지 않다
    assert sorted(f["vector_rank"] for f in found) == [1, 2, 3]
    by_vector_rank = sorted(found, key=lambda f: f["vector_rank"])
    assert [f["similarity"] for f in by_vector_rank] == sorted((f["similarity"] for f in found), reverse=True)
    assert all(-1 <= f["similarity"] <= 1 for f in found)


@pytest.mark.django_db(transaction=True)
def test_a_hit_found_one_way_only_says_so_and_carries_no_made_up_score(tenant_with_key, fake_chat_llm):
    from apps.rag import services
    from apps.rag.graph_store import GraphStore

    tenant, _ = tenant_with_key
    _two_documents(tenant)
    GraphStore(str(tenant.id)).upsert_mention("manual:영업 시간", "영업 시간", "policy", "평일 낮")  # 임베딩 없음

    def found_for(query: str, top_k: int) -> dict:
        hits = services.local_search(tenant.id, query, top_k=top_k)
        return {f["text"].split(":")[0]: f for f in services.hits_as_evidence(hits)["found"]}

    graph_only = found_for("영업 시간", 1)["영업 시간"]
    assert graph_only["sources"] == ["graph"]
    assert graph_only["vector_rank"] is None and graph_only["similarity"] is None

    both = found_for("환불 기한", 3)["환불 기한"]
    assert both["sources"] == ["graph", "vector"] and both["vector_rank"]

    vector_only = found_for("zzz qqq", 3)
    assert vector_only and all(f["sources"] == ["vector"] and f["vector_rank"] for f in vector_only.values())


@pytest.mark.django_db(transaction=True)
async def test_knowledge_search_badge_uses_the_same_word(tenant_with_key, fake_chat_llm):
    from apps.flows import services
    from apps.flows.node_events import summary

    tenant, _ = tenant_with_key
    await adb(_two_documents)(tenant)
    flow = await adb(services.create_flow)(tenant.id, "FAQ 배지", _kb_graph())
    events: list[tuple[str, dict]] = []

    await services.run_test_turn(
        tenant.id, flow.id, "환불 기한 반품 배송비 배송 기간이 궁금해요", on_node_event=lambda n, d: events.append((n, d))
    )

    badge = next(d["summary"] for n, d in events if n == "node_end" and d["node_id"] == "kb")
    assert badge == "찾은 지식 3건"
    assert summary("knowledge_search", None, {"output": {"chunks": 6}}) == "찾은 지식 6건"  # 옛 기록도 읽는다


@pytest.mark.django_db(transaction=True)
async def test_knowledge_search_without_hits_says_nothing_found(tenant_with_key, fake_chat_llm):
    from apps.flows import services

    tenant, _ = tenant_with_key
    flow = await adb(services.create_flow)(tenant.id, "빈 지식", _kb_graph())

    result = await services.run_test_turn(tenant.id, flow.id, "아무 문서도 없다")

    search = next(t for t in result.trace if t["kind"] == "knowledge_search")
    assert search["record"]["reason"] == "찾은 지식이 없음"
    assert search["record"]["output"]["found"] == [] and search["record"]["output"]["entities"] == 0
