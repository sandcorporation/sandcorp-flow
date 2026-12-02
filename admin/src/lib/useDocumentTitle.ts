import { useEffect } from 'react'

export const PRODUCT_NAME = 'Sandcorp Flow'

/** 탭 제목을 「<화면> · Sandcorp Flow」로 둔다(#606) — 로그인·시작하기·조직 선택·체험처럼 대시보드 셸 밖의 화면용. 떠나면 앞 제목으로 돌린다. */
export function useDocumentTitle(screen: string) {
  useEffect(() => {
    const before = document.title
    document.title = `${screen} · ${PRODUCT_NAME}`
    return () => { document.title = before }
  }, [screen])
}
