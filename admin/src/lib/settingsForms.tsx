import { createContext, useContext, useEffect } from 'react'

/**
 * 설정 화면의 폼들이 서로의 오류를 지우게 하는 신호(#606). 한 폼을 저장하면 다른 폼에 남은 앞 오류는 이제 사실이 아니다 —
 * 폼마다 자기 오류 상태를 들고 있어 부모가 직접 지울 수 없는 칸(허용 사이트·비밀·허용 도메인)이 이 신호로 스스로 지운다.
 * 공급자가 없으면(흐름 편집기의 붙이기 패널) 아무 일도 하지 않는다.
 */
export type SettingsForms = { last: string; tick: number; announce: (form: string) => void }
export const SettingsFormsContext = createContext<SettingsForms>({ last: '', tick: 0, announce: () => {} })

/** 이 폼이 저장을 시작했다고 알린다. */
export const useAnnounceForm = () => useContext(SettingsFormsContext).announce

/** 다른 폼이 저장을 시작하면 `clear` 를 부른다. */
export function useClearOnOtherForm(form: string, clear: () => void) {
  const { last, tick } = useContext(SettingsFormsContext)
  useEffect(() => { if (tick > 0 && last !== form) clear() }, [tick]) // eslint-disable-line react-hooks/exhaustive-deps
}
