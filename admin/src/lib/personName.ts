/** 인증 서비스가 이름 앞에 붙여 보내는 「회원 」 머리말은 가게 주인에게도 어색하다 — 이름만 보인다(#497, #605). */
export const personName = (name: string): string => name.replace(/^회원\s+/, '')
