/**
 * 법령·조례·공고 원문 문장을 법규검토표 '내용' 칸용 한 줄로 줄인다.
 * 원칙: 표에는 "무엇이 · 얼마(수치)" 만. 원문 전체는 근거 보기(sources 발췌)에 남긴다.
 */
const NUM = /\d[\d.,]*\s*(?:배|m|미터|퍼센트|%|데시벨|dB|세대|대|층|㎡|제곱미터|분의\s*\d)/;
const BOUND = /(이상|이하|미만|초과|이내)/;

/** 개정 표기·항 번호·'영 제n조에 따라' 같은 머리말 제거 */
export function cleanLegal(line: string): string {
  return line
    .replace(/[<(（]\s*(?:개정|신설|전문개정|본조신설|삭제)[^)>）]*[)>）]/g, "")
    .replace(/^\s*(?:[①-⑳]|\d{1,2}\.|[가-하]\.|ㅇ|○|•|·|-|\*+)\s*/, "")
    .replace(/^(?:법|영|시행령|이\s*법)?\s*제\d+조(?:의\d+)?(?:제\d+항)?(?:제\d+호)?(?:[가-하]목)?에\s*따라\s*/, "")
    .replace(/\s*[\\"]\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** 한 줄 요약: 짧으면 그대로, 길면 앞 절 + 수치가 들어간 구절 */
export function shortLine(line: string, max = 100): string {
  const l = cleanLegal(line);
  if (l.length <= max) return l;
  const m = l.match(NUM);
  if (!m || m.index === undefined) return l.slice(0, max).replace(/\s\S*$/, "") + " …";
  // 수치 구절: 수치 앞 30자 ~ 경계어(이상·이하 등)까지
  const after = l.slice(m.index);
  const b = after.match(BOUND);
  const end = m.index + (b && b.index !== undefined && b.index < 40 ? b.index + b[0].length : m[0].length);
  let start = Math.max(0, m.index - 36);
  const sp = l.lastIndexOf(" ", m.index - 1);
  if (sp > start) start = l.lastIndexOf(" ", start) + 1 || start;
  const core = l.slice(start, end).trim();
  const head = l.slice(0, Math.min(40, start)).replace(/\s\S*$/, "");
  return start <= 0 ? core : `${head} … ${core}`;
}

/** 채광·인동거리 문장 → 규칙 한 줄 */
export function spacingDigest(line: string): string {
  const l = cleanLegal(line);
  const times = l.match(/높이의\s*(\d(?:\.\d+)?)\s*배/)?.[1] ?? l.match(/높이의\s*(\d분의\s*\d)/)?.[1]?.replace(/\s+/g, "");
  const meters = l.match(/(\d+(?:\.\d+)?)\s*(?:m|미터)\s*이상/)?.[1];
  const t = times ? `높이의 ${times}${/분의/.test(times) ? "" : "배"} 이상` : meters ? `${meters}m 이상` : "";
  if (/부대시설\s*또는\s*복리시설/.test(l) && t) return `주거동 ↔ 부대·복리시설: 시설 높이의 ${times ?? ""}${times && !/분의/.test(times) ? "배" : ""} 이상`.replace("높이의 배", "높이의");
  if (/서로\s*마주\s*보는/.test(l) && /주된\s*개구부/.test(l)) return t ? `마주보는 동(높은 동 주된 창이 낮은 동을 향하면): 낮은 동 ${t}` : "마주보는 동(높은 동 주된 창이 낮은 동을 향하면): 별도 배수 — 원문 확인";
  if (/다세대/.test(l) && /적용하지\s*않/.test(l)) return `다세대: 채광창 벽면~인접대지경계 ${meters ?? "1"}m 이상이면 채광 이격 미적용`;
  if (/채광/.test(l) && /직각/.test(l) && t) return `채광창 벽면 앞 이격: 건축물 각 부분 ${t}`;
  if (/(동일한\s*대지|마주\s*보|건축물\s*각\s*부분\s*사이)/.test(l) && t) return `같은 대지 안 동간 거리: ${t}`;
  return shortLine(l, 90);
}

/** 공고문의 가.·나.·다. 항목 묶음을 항목별 한 줄로 나눈다 */
export function splitItems(text: string): string[] {
  return text.replace(/\s+/g, " ").split(/\s(?=[가-하]\.\s)|(?<=\.)\s(?=[가-하]\.)|(?=ㅇ\s)/).map((s) => cleanLegal(s)).filter((s) => s.length >= 6);
}

/** 앞 20자가 같은(사실상 같은) 줄 제거 */
export function dedupeLoose(lines: string[]): string[] {
  const out: string[] = [];
  for (const l of lines) {
    const k = l.replace(/[\s·•∙\-]/g, "").slice(0, 20);
    if (!out.some((o) => o.replace(/[\s·•∙\-]/g, "").slice(0, 20) === k || o.includes(l))) out.push(l);
  }
  return out;
}
