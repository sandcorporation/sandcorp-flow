import { appsFlowsApiFlowsGetVersion } from '../generated/endpoints/flows/flows'
import { isDemoApiUrl } from './httpToolWarn'
import { kindLabel } from './flowGraph'

type VersionGraph = { graph?: { nodes?: { kind: string; name?: string; config?: { url?: unknown } }[] } }

/**
 * 배포·승인할 버전에서 예제용 가짜 API 를 부르는 HTTP 도구 단계의 이름을 모은다(#502, #537).
 * 서버도 막지 않으니(#131) 배포하는 사람(요청자·승인자)에게 확인창이 알린다. 버전을 못 읽으면 던진다 — 부른 쪽이 문구를 보인다.
 */
export async function demoStepNames(flowId: string, version: number): Promise<string[]> {
  const v = (await appsFlowsApiFlowsGetVersion(flowId, version)).data as unknown as VersionGraph // failure-ok: 부른 쪽이 catch 해 문구를 보인다
  return (v.graph?.nodes ?? [])
    .filter((n) => n.kind === 'http_tool' && typeof n.config?.url === 'string' && isDemoApiUrl(n.config.url))
    .map((n) => n.name || kindLabel(n.kind))
}
