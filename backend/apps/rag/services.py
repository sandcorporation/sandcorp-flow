"""지식 읽기 서비스 — 테넌트 API·에이전트 노드·MCP 읽기 도구가 같은 쿼리를 쓴다(#77).

모든 함수 첫 인자는 ``tenant_id``(범위 강제). 읽기 전용.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from django.core.exceptions import ValidationError as DjangoValidationError

from apps.rag.models import Document

if TYPE_CHECKING:
    from apps.rag.graph_store import GraphStore


def list_documents(tenant_id: uuid.UUID | str, *, offset: int = 0, limit: int | None = None) -> list[Document]:
    """테넌트 문서(오래된 순 — 목록 순서가 쪽마다 흔들리지 않게 id로 한 번 더 고정)."""
    qs = Document.objects.filter(tenant_id=tenant_id).order_by("created_at", "id")
    return list(qs[offset:] if limit is None else qs[offset : offset + limit])


def graph_freshness(tenant_id: uuid.UUID | str) -> str:
    """Tenant Knowledge Graph 신선도(fresh/stale/rebuilding)."""
    from apps.rag.graph_store import GraphStore

    return GraphStore(str(tenant_id)).get_freshness()


@dataclass
class EntityHit:
    """질의에 맞은 엔티티 하나와 아직 나오지 않은 1홉 관계(엔티티마다 중복 없이)."""

    name: str
    entity_type: str | None
    description: str | None
    source_document_id: str | None
    relations: list[dict[str, str | None]] = field(default_factory=list)
    sources: list[str] = field(default_factory=list)
    """어떻게 찾았는지(``"graph"`` 이름·설명 일치, ``"vector"`` 의미 검색) — ``GraphStore.search_entities``."""
    vector_rank: int | None = None
    similarity: float | None = None


def local_search(tenant_id: uuid.UUID | str, query: str, *, top_k: int = 5, store: GraphStore | None = None,
                 embed: Callable[[], list[float]] | None = None) -> list[EntityHit]:
    """엔티티 중심 근거 — 질의로 resolved Entity를 찾고 그 이웃 관계를 모은다(ADR-0010).

    턴 노드는 미리 연 ``store``와 미리 받아 둔 질의 벡터 ``embed``를 넘긴다(임베딩 HTTP를 thread-sensitive 스레드
    밖에서 하려고, #262). 없으면 여기서 열고 ``search_entities``가 임베딩을 부른다.
    """
    from apps.rag.graph_store import GraphStore

    gs = store or GraphStore.for_search(tenant_id)  # 체험 테넌트는 도서관의 자기 예제 묶음만(#134)
    hits: list[EntityHit] = []
    seen_entities: set[str] = set()
    seen_edges: set[tuple[str, str, str | None]] = set()
    for ent in gs.search_entities(query, top_k=top_k, embed=embed):
        name = ent["name"]
        if name in seen_entities:
            continue
        seen_entities.add(name)
        hit = EntityHit(name, ent.get("entity_type"), ent.get("description"), ent.get("source_document_id"),
                        sources=ent.get("sources", []), vector_rank=ent.get("vector_rank"), similarity=ent.get("similarity"))
        for edge in gs.neighbors(name)["edges"]:
            key = (edge["source"], edge["target"], edge.get("description"))
            if key in seen_edges:
                continue
            seen_edges.add(key)
            hit.relations.append({"source": edge["source"], "target": edge["target"], "description": edge.get("description")})
        hits.append(hit)
    return hits


def hits_as_chunks(hits: list[EntityHit]) -> list[str]:
    """에이전트 프롬프트용 근거 문자열(엔티티 설명 다음에 그 관계)."""
    chunks: list[str] = []
    for hit in hits:
        chunks.append(f"{hit.name}: {hit.description}".strip(": ") if hit.description else hit.name)
        chunks.extend(f"{r['source']} —{r.get('description') or ''}→ {r['target']}" for r in hit.relations)
    return chunks


EVIDENCE_LIMIT = 10
EVIDENCE_TEXT_CHARS = 40


def hits_as_evidence(hits: list[EntityHit], *, limit: int = EVIDENCE_LIMIT) -> dict:
    """판단 기록용 근거 요약(#533) — 찾은 지식 건수(엔티티)와 거기 딸린 관계 수를 나눠 세고, 어느 문서의 무엇을 찾았는지 싣는다.

    ``found[i]`` = ``{document(이름, 모르면 None), text(앞 40자), entity_type, rank, sources, vector_rank, similarity}``(#567).
    ``rank`` 는 모델에 건넨 순서(1부터)다. 검색이 그래프 일치와 의미 검색의 합집합이라 둘을 합친 단일 점수는 없다 —
    ``sources``(``"graph"``·``"vector"``)로 출처를, 의미 검색으로 찾은 것만 ``vector_rank``·``similarity`` 를 싣고 나머지는 None.
    문서 이름은 그래프가 돌려준 문서 id 로만 한 번에 찾는다(자기 테넌트 검색 결과에 든 id 뿐).
    """
    ids = {h.source_document_id for h in hits[:limit] if h.source_document_id}
    names: dict[str, str] = {}
    if ids:
        try:
            names = {str(pk): name for pk, name in Document.objects.filter(pk__in=ids).values_list("pk", "name")}
        except (ValueError, DjangoValidationError):  # 문서 id 가 UUID 가 아닌 옛 행
            names = {}
    found = []
    for rank, hit in enumerate(hits[:limit], start=1):
        text = f"{hit.name}: {hit.description}".strip(": ") if hit.description else hit.name
        found.append({
            "rank": rank, "sources": hit.sources, "vector_rank": hit.vector_rank, "similarity": hit.similarity,
            "document": names.get(str(hit.source_document_id)) if hit.source_document_id else None,
            "text": text[:EVIDENCE_TEXT_CHARS], "entity_type": hit.entity_type,
        })
    return {"entities": len(hits), "relations": sum(len(h.relations) for h in hits), "found": found}


def search_subgraph(tenant_id: uuid.UUID | str, query: str) -> dict[str, list]:
    """Knowledge Graph 인스펙터 — 이름/설명 매칭 엔티티 + 각 1홉 이웃을 {nodes, edges}로."""
    from apps.rag.graph_store import GraphStore

    gs = GraphStore.for_search(tenant_id)  # 체험 테넌트는 도서관의 자기 예제 묶음만(#134)
    nodes_by_name: dict[str, dict] = {}
    edges: list[dict] = []
    seen_edges: set[tuple[str, str]] = set()
    for ent in gs.search_entities(query):
        sub = gs.neighbors(ent["name"])
        for n in sub["nodes"]:
            nodes_by_name[n["name"]] = n
        for e in sub["edges"]:
            key = (e["source"], e["target"])
            if key not in seen_edges:
                seen_edges.add(key)
                edges.append(e)
    return {"nodes": list(nodes_by_name.values()), "edges": edges}


# ── 쓰기(#214) — 테넌트 API·MCP 쓰기 도구가 같은 함수를 쓴다 ────────────────────


def ensure_upload_allowed(tenant_id: uuid.UUID | str) -> None:
    """체험 테넌트(#134)는 문서를 들이지 않는다. 막히면 ``try_tenant.TryRestricted``."""
    from apps.tenants import try_tenant

    try_tenant.ensure_allowed(uuid.UUID(str(tenant_id)), "upload")


def register_url_document(tenant_id: uuid.UUID | str, url: str) -> Document:
    """URL 하나를 Document로 등록하고 가져오기·인제스션을 큐에 넣는다(재귀 크롤 아님)."""
    from apps.rag.tasks import ingest_document

    doc = Document.objects.create(
        tenant_id=tenant_id,
        name=url,
        mime_type="text/html",
        source_type=Document.SOURCE_URL,
        source_url=url,
    )
    ingest_document.delay(str(doc.id), str(tenant_id), "text/html")
    return doc


def refetch_url_document(doc: Document) -> Document:
    """웹 Document를 다시 가져온다: 기존 그래프 기여분을 지우고 pending으로 돌려 다시 인제스션(교체)."""
    from apps.rag.graph_store import GraphStore
    from apps.rag.tasks import ingest_document

    GraphStore(str(doc.tenant_id)).delete_document(str(doc.id))
    doc.status = Document.STATUS_PENDING
    doc.save(update_fields=["status", "updated_at"])
    ingest_document.delay(str(doc.id), str(doc.tenant_id), "text/html")
    return doc


def delete_document(doc: Document) -> None:
    """지식그래프 정리(출처에서 제거 후 고아 prune, 공유 Entity 보존) 뒤 문서 행을 지운다."""
    from django.db import transaction

    from apps.rag.graph_store import GraphStore

    # 문서 행을 잠그고 그래프 → 행 순으로 지운다. 처리 태스크의 그래프 쓰기는 같은 잠금(latest_label)을 먼저 잡으므로,
    # 쓰기가 먼저면 이 삭제가 그 커밋 뒤에 그래프를 지우고, 삭제가 먼저면 쓰기가 사라진 문서를 보고 되돌려진다 —
    # 고아 그래프가 남지 않는다(#458).
    with transaction.atomic():
        Document.objects.select_for_update().filter(pk=doc.pk).first()
        GraphStore(str(doc.tenant_id)).delete_document(str(doc.id))
        doc.delete()


def start_graph_rebuild(tenant_id: uuid.UUID | str) -> None:
    """Tenant Knowledge Graph의 Community 재구축을 큐에 넣는다(진행 중이어도 HTTP와 같이 그대로 넣는다)."""
    from apps.rag.tasks import rebuild_graph_communities

    rebuild_graph_communities.delay(str(tenant_id))


def chunk_count(doc: Document) -> int:
    from apps.rag.graph_store import GraphStore

    return len(GraphStore(str(doc.tenant_id)).query_text_units(str(doc.id)))
