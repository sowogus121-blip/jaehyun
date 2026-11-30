/**
 * LH 신축매입약정 공고문 전문에서 사업 여부·대안을 바꾸는 조항을 찾아 원문 그대로 돌려준다.
 * (주차·평면 수치 추출과 별개로, 문서 전체를 훑어 빠뜨리기 쉬운 조항을 잡는다)
 */
export interface LhKeyClause { topic: string; text: string; page?: number }

const TOPICS: Array<{ topic: string; re: RegExp; must?: RegExp }> = [
  { topic: "근린생활시설", re: /근린생활시설[^。\n]{0,40}(매입하지|매입\s*지양|매입\s*제외|설치\s*지양)|근생이\s*포함된\s*주택/ },
  { topic: "사전컨설팅", re: /\d+\s*호\s*이상[^。\n]{0,30}사전\s*컨설팅[^。\n]{0,20}(필수|의무)/ },
  { topic: "입주유형 혼합", re: /입주유형[^。\n]{0,20}혼합[^。\n]{0,30}지양/ },
  { topic: "주택유형 혼합", re: /주택유형[^。\n]{0,20}혼합[^。\n]{0,40}(지양|자주식)/ },
  { topic: "차량출입구", re: /차량\s*출입구[^。\n]{0,40}(불허|사전\s*확인)/ },
  { topic: "접수방법", re: /신청\s*방법\s*[:：][^。\n]{0,40}(우편|방문|온라인)/ },
  { topic: "접수기간", re: /신청\s*접수\s*기간\s*[:：][^。\n]{0,60}/ },
  { topic: "매입목표 초과 조기마감", re: /접수\s*물량이\s*매입\s*목표를\s*초과[^。\n]{0,60}/ },
  { topic: "지하층 세대", re: /지하\s*층?[^。\n]{0,15}(세대|주택)[^。\n]{0,20}(불가|제외|금지)/ },
];

/** 페이지 구분자("-- 3 of 35 --")를 기준으로 쪽 번호를 붙인다 */
function pageAt(text: string, idx: number): number | undefined {
  const before = text.slice(0, idx);
  const m = [...before.matchAll(/--\s*(\d+)\s*of\s*\d+\s*--/g)].pop();
  return m ? Number(m[1]) + 1 : undefined;
}

export function extractLhKeyClauses(fullText: string): LhKeyClause[] {
  const t = fullText.replace(/\r/g, "");
  const out: LhKeyClause[] = [];
  for (const { topic, re } of TOPICS) {
    const flat = t.replace(/[ \t]+/g, " ");
    const g = new RegExp(re.source, "g");
    let m: RegExpExecArray | null;
    let n = 0;
    while ((m = g.exec(flat)) && n < 2) {
      // 문장 단위로 앞뒤를 넓혀 원문 그대로
      const s = Math.max(flat.lastIndexOf("\n", m.index - 1), flat.lastIndexOf(". ", m.index - 1), m.index - 120);
      let e = flat.indexOf("\n", m.index + m[0].length);
      const e2 = flat.indexOf(". ", m.index + m[0].length);
      e = Math.min(e < 0 ? flat.length : e, e2 < 0 ? flat.length : e2 + 1, m.index + m[0].length + 160);
      const text = flat.slice(s + 1, e).replace(/\s+/g, " ").trim();
      if (text && !out.some((o) => o.topic === topic && o.text === text)) { out.push({ topic, text, page: pageAt(flat, m.index) }); n++; }
    }
  }
  return out;
}
