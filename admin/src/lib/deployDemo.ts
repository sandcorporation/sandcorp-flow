import { appsFlowsApiFlowsGetVersion } from '../generated/endpoints/flows/flows'
import { isDemoApiUrl } from './httpToolWarn'
import { kindLabel } from './flowGraph'

type VersionGraph = { graph?: { nodes?: { id: string; kind: string; name?: string; config?: { url?: unknown } }[] } }

/**
 * 배포·승인할 버전에서 예제용 가짜 API 를 부르는 HTTP 도구 단계의 이름을 모은다(#502, #537).
 * 서버도 막지 않으니(#131) 배포하는 사람(요청자·승인자)에게 확인창이 알린다. 버전을 못 읽으면 던진다 — 부른 쪽이 문구를 보인다.
 */
export type DemoStep = { id: string; name: string }

/** 위와 같되 단계 id 도 준다 — 확인창의 「단계 열기」가 그 단계를 편집기에서 고른다(#609). */
export async function demoSteps(flowId: string, version: number): Promise<DemoStep[]> {
  const v = (await appsFlowsApiFlowsGetVersion(flowId, version)).data as unknown as VersionGraph // failure-ok: 부른 쪽이 catch 해 문구를 보인다
  return (v.graph?.nodes ?? [])
    .filter((n) => n.kind === 'http_tool' && typeof n.config?.url === 'string' && isDemoApiUrl(n.config.url))
    .map((n) => ({ id: n.id, name: n.name || kindLabel(n.kind) }))
}

export async function demoStepNames(flowId: string, version: number): Promise<string[]> {
  return (await demoSteps(flowId, version)).map((s) => s.name)
}
