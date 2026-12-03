import { createContext, useCallback, useContext, useEffect, useState } from 'react'

/**
 * 설정 화면의 폼들이 서로의 오류를 지우게 하는 신호(#606). 한 폼을 저장하면 다른 폼에 남은 앞 오류는 이제 사실이 아니다 —
 * 폼마다 자기 오류 상태를 들고 있어 부모가 직접 지울 수 없는 칸(허용 사이트·비밀·허용 도메인)이 이 신호로 스스로 지운다.
 * 신호는 화면에 하나다(#634): 안쪽 묶음은 바깥 공급자가 있으면 그것을 그대로 쓴다.
 * 공급자가 없으면(흐름 편집기의 붙이기 패널) 아무 일도 하지 않는다.
 */
export type SettingsForms = { last: string; tick: number; announce: (form: string) => void }
export const SettingsFormsContext = createContext<SettingsForms | null>(null)

/** 공급자가 드는 신호 상태. `onAnnounce` 는 공급자 자신이 든 오류를 지운다. */
export function useSettingsForms(onAnnounce?: (form: string) => void): SettingsForms {
  const [forms, setForms] = useState({ last: '', tick: 0 })
  const announce = (form: string) => {
    setForms((x) => ({ last: form, tick: x.tick + 1 }))
    onAnnounce?.(form)
  }
  return { ...forms, announce }
}

/** 이 폼이 저장을 시작했다고 알린다. */
export function useAnnounceForm() {
  const announce = useContext(SettingsFormsContext)?.announce
  return useCallback((form: string) => announce?.(form), [announce])
}

/** 다른 폼이 저장을 시작하면 `clear` 를 부른다. */
export function useClearOnOtherForm(form: string, clear: () => void) {
  const forms = useContext(SettingsFormsContext)
  const tick = forms?.tick ?? 0
  useEffect(() => { if (tick > 0 && forms?.last !== form) clear() }, [tick]) // eslint-disable-line react-hooks/exhaustive-deps
}
