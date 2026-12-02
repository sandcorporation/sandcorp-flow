"""예제 시드(#35): 지식 묶음 적재와 Sandcorp 테넌트(홈 상담 흐름).

- ``seed_example_knowledge``: 예제의 작은 문서들을 테넌트 지식으로 적재한다. 문서 id가 (테넌트, 예제, 이름)에서 정해져
  다시 돌려도 중복이 없다(이미 ready면 건너뜀, 실패·중단분만 다시).
- ``seed_sandcorp_tenant``: slug ``sandcorp`` 테넌트와 공개 흐름 「Sandcorp 홈 상담」(예제 ① 그대로)을 만든다.
  문의는 받지 않고 홈 문의 폼으로 안내만 하므로 설정값·비밀·허용 도메인이 없다. 「공개 흐름 보기」를 켠다(#39).
  플랫폼 키(``PLATFORM_OPENAI_API_KEY``)가 있으면 LLM·임베딩·OCR Provider를 그 키·``PLATFORM_LLM_MODEL``·
  ``PLATFORM_EMBED_MODEL``로 설정한다(암호화 저장, 매번 env 값으로 맞춘다). 키가 비면 Provider는 건드리지 않는다.
"""
from __future__ import annotations

import os
import secrets
import uuid
from dataclasses import dataclass

from django.conf import settings

from apps.flows.example_catalog import EXAMPLES, SANDCORP_HOME, example_graph
from apps.flows.schema import JSON

SANDCORP_SLUG = "sandcorp"
SANDCORP_NAME = "Sandcorp"
SANDCORP_FLOW_NAME = "Sandcorp 홈 상담"
_DOC_NAMESPACE = uuid.UUID("5a2c3f0e-35b1-4f7e-9d0a-0f1e2d3c4b5a")


class UnknownExample(KeyError):
    pass


class PlatformProviderError(Exception):
    """플랫폼 env로 Provider를 설정할 수 없다(모르는 임베딩 모델 등)."""


# OpenAI 임베딩 모델 → 원래 차원. 테넌트 Provider는 `dimensions`를 보내지 않으므로 원래 차원이어야 한다.
OPENAI_EMBED_DIMS = {"text-embedding-3-small": 1536, "text-embedding-3-large": 3072, "text-embedding-ada-002": 1536}


# apply_platform_providers 가 쓰는 칸 — 호출한 쪽이 이 칸만 저장해 다른 경로가 바꾼 칸을 되돌리지 않는다(#456).
PLATFORM_PROVIDER_FIELDS = (
    "llm_provider_type", "embed_provider_type", "ocr_provider_type",
    "llm_base_url", "embed_base_url", "ocr_base_url",
    "llm_api_key", "embed_api_key", "ocr_api_key",
    "model_id", "ocr_model", "extraction_model", "embed_model", "embed_dim",
)


def apply_platform_providers(config) -> bool:
    """플랫폼 키가 있으면 LLM·임베딩·OCR Provider를 그 키로 맞추고 True(키가 비면 아무것도 안 하고 False).

    키 검증(외부 호출)은 하지 않는다 — 시드는 배포 직후 돌고, 틀린 키는 첫 대화의 Provider 오류로 드러난다.
    """
    key = settings.PLATFORM_OPENAI_API_KEY
    if not key:
        return False
    embed_model = settings.PLATFORM_EMBED_MODEL
    if embed_model not in OPENAI_EMBED_DIMS:
        raise PlatformProviderError(
            f"PLATFORM_EMBED_MODEL={embed_model!r}의 차원을 모릅니다({', '.join(OPENAI_EMBED_DIMS)} 중 하나).")
    from apps.tenants.crypto import encrypt_secret

    base_url = "" if settings.PLATFORM_OPENAI_BASE_URL.rstrip("/") == "https://api.openai.com/v1" \
        else settings.PLATFORM_OPENAI_BASE_URL
    enc = encrypt_secret(key)
    config.llm_provider_type = config.embed_provider_type = config.ocr_provider_type = "openai"
    config.llm_base_url = config.embed_base_url = config.ocr_base_url = base_url
    config.llm_api_key = config.embed_api_key = config.ocr_api_key = enc
    config.model_id = config.ocr_model = settings.PLATFORM_LLM_MODEL
    config.extraction_model = ""  # 빈값 = 대화 모델과 같다
    config.embed_model = embed_model
    config.embed_dim = OPENAI_EMBED_DIMS[embed_model]
    return True


class KnowledgeSeedError(Exception):
    """일부 문서의 적재가 실패했다(Provider 미설정 등). 다시 돌리면 실패분만 이어 적재한다."""


def _doc_id(tenant_id: uuid.UUID, example_id: str, name: str) -> uuid.UUID:
    return uuid.uuid5(_DOC_NAMESPACE, f"{tenant_id}:{example_id}:{name}")


def example_doc_ids(tenant_id: uuid.UUID, example_id: str) -> list[uuid.UUID]:
    """그 테넌트에 적재된(또는 적재될) 예제 문서들의 id — 체험 테넌트의 지식 검색을 이 묶음으로 좁힐 때 쓴다(#134)."""
    if example_id not in EXAMPLES:
        raise UnknownExample(example_id)
    return [_doc_id(tenant_id, example_id, item.name) for item in EXAMPLES[example_id].docs]


def seed_example_knowledge(tenant_id: uuid.UUID, example_id: str, *, force: bool = False) -> list:
    """예제의 지식 문서를 테넌트에 적재하고 Document 목록을 돌려준다. ``force``면 ready여도 다시 적재."""
    from apps.rag.models import Document
    from apps.rag.tasks import ingest_document

    if example_id not in EXAMPLES:
        raise UnknownExample(example_id)
    media = os.path.join(settings.MEDIA_ROOT, "documents")
    os.makedirs(media, exist_ok=True)
    docs, failed, ingested = [], [], False
    for item in EXAMPLES[example_id].docs:
        doc_id = _doc_id(tenant_id, example_id, item.name)
        doc, _ = Document.objects.get_or_create(
            id=doc_id, defaults={"tenant_id": tenant_id, "name": item.name, "mime_type": "text/plain"}
        )
        if doc.status != Document.STATUS_READY or force:
            with open(os.path.join(media, str(doc_id)), "w", encoding="utf-8") as f:
                f.write(item.text)
            ingested = True
            try:
                ingest_document.apply(args=(str(doc_id), str(tenant_id), "text/plain"), throw=True)
            except Exception:  # 태스크가 Document를 failed로 표시했다 — 나머지 문서를 계속 적재한다
                failed.append(item.name)
            doc.refresh_from_db()
        docs.append(doc)
    if ingested:
        # 적재 직후 그래프는 stale(엔티티 해소 대기)이다. 관리 화면의 「재구축」 버튼을 누를 사람이 없는
        # 시드 경로에서는 여기서 SAME_AS를 다시 맺고 fresh로 돌린다(#144).
        from apps.rag.community_builder import rebuild_communities

        rebuild_communities(str(tenant_id))
    if failed:
        raise KnowledgeSeedError(f"{example_id}: {', '.join(failed)} 적재 실패 — 테넌트 Provider 설정을 확인하고 다시 돌리세요.")
    return docs


@dataclass(frozen=True)
class SandcorpSeed:
    tenant_id: uuid.UUID
    flow_id: uuid.UUID
    created_tenant: bool
    flow_action: str  # "created" | "updated" | "kept"
    providers_set: bool = False  # 플랫폼 키로 Provider를 맞췄나(False = env에 키 없음)
    embed_changed: bool = False  # 임베딩 벡터 공간이 바뀌었나(그러면 이미 적재된 지식을 다시 임베딩해야 한다)


def seed_sandcorp_tenant(*, update_flow: bool = False) -> SandcorpSeed:
    """Sandcorp 테넌트·공개 흐름을 만든다(있으면 그대로). ``update_flow``면 예제 ① 그래프로 흐름을 다시 만들어 배포한다.

    관리 화면에서 고친 흐름을 덮어쓰지 않도록, 기본은 이미 있는 흐름을 건드리지 않는다.
    """
    from django.db import transaction

    from apps.flows import services
    from apps.flows.models import Flow
    from apps.tenants.models import Tenant

    with transaction.atomic():
        tenant = Tenant.objects.filter(slug=SANDCORP_SLUG).first()
        created = tenant is None
        if tenant is None:
            tenant = Tenant.objects.create_with_key(name=SANDCORP_NAME, raw_key=secrets.token_urlsafe(32))
            tenant.slug = SANDCORP_SLUG
            tenant.save(update_fields=["slug"])
        config = tenant.config
        old_embed = (config.embed_provider_type, config.embed_base_url, config.embed_model, config.embed_dim)
        providers = apply_platform_providers(config)
        config.public_flow_view = True
        config.save(update_fields=[*PLATFORM_PROVIDER_FIELDS, "public_flow_view", "updated_at"])
        embed_changed = old_embed != (config.embed_provider_type, config.embed_base_url, config.embed_model,
                                      config.embed_dim)
        flow = Flow.objects.for_tenant(tenant.id).filter(name=SANDCORP_FLOW_NAME).first()
        if flow is not None and not update_flow:
            return SandcorpSeed(tenant.id, flow.id, created, "kept", providers, embed_changed)

        graph = example_graph(SANDCORP_HOME)
        if flow is None:
            flow = services.create_flow(tenant.id, SANDCORP_FLOW_NAME, graph)
            action = "created"
        else:
            services.save_draft(tenant.id, flow.id, graph)
            action = "updated"
        version = services.save_version(tenant.id, flow.id, note="예제 ①로 시드").version
        services.deploy_version(tenant.id, flow.id, version.number)
        Flow.objects.for_tenant(tenant.id).exclude(pk=flow.pk).filter(is_public=True).update(is_public=False)
        Flow.objects.filter(pk=flow.pk).update(is_public=True)
        return SandcorpSeed(tenant.id, flow.id, created, action, providers, embed_changed)
