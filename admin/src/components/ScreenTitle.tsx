/** 화면 제목(h1) — 눈에는 보이지 않고 낭독기에만 읽힌다(#572). 메뉴 이름과 같은 낱말. 자기 h1 이 있는 화면(문서·흐름·상담 콘솔)은 쓰지 않는다. */
export default function ScreenTitle({ children }: { children: string }) {
  return <h1 className="sr-only">{children}</h1>
}
