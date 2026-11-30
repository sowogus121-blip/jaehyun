/**
 * 용도지역 조례 별표(건축할 수 있는 건축물)의 오피스텔(업무시설) 조건 판독.
 * 예) 서울 도시계획 조례 별표 6(제3종일반주거) 제8호:
 *   업무시설(오피스텔의 경우 너비 20미터 이상 도로에 접한 대지 … 너비 12미터까지 완화할 수 있다.)
 *   로서 해당 용도에 쓰이는 바닥면적의 합계가 3천제곱미터 미만인 것
 */
export type OfficetelLimits = {
  minRoad?: number;        // 오피스텔 접도 최소 도로 폭(m)
  relaxRoad?: number;      // 구청장 지정·공고 구역 완화 도로 폭(m)
  maxFloorArea?: number;   // 업무시설 바닥면적 합계 한도(㎡)
  exclusive: boolean;      // true = 미만, false = 이하
  item: string;            // 해당 호 원문
};

const num = (s: string): number => {
  const t = s.replace(/[,\s]/g, "");
  const m = t.match(/^(\d+(?:\.\d+)?)(천|만)?$/);
  if (!m) return NaN;
  return Number(m[1]) * (m[2] === "천" ? 1000 : m[2] === "만" ? 10000 : 1);
};

export function officetelAnnexLimits(text: string): OfficetelLimits | null {
  const t = text.replace(/\s+/g, " ");
  const at = t.search(/오피스텔/);
  if (at < 0) return null;
  // 해당 호의 시작(앞쪽 마지막 "N. ")과 끝(다음 "N. 「")
  const head = t.slice(0, at);
  const starts = [...head.matchAll(/(?:^|\s)\d{1,2}\.\s/g)];
  const start = starts.length ? starts[starts.length - 1].index! : Math.max(0, at - 200);
  const rest = t.slice(at);
  const endRel = rest.search(/\s\d{1,2}\.\s*「/);
  const item = t.slice(start, endRel >= 0 ? at + endRel : at + 600).trim();
  if (!/업무시설|오피스텔/.test(item)) return null;
  const road = item.match(/오피스텔의?\s*경우\s*(?:에는\s*)?너비\s*(\d+(?:\.\d+)?)\s*(?:미터|m)\s*이상/);
  const relax = item.match(/너비\s*(\d+(?:\.\d+)?)\s*(?:미터|m)\s*까지\s*완화/);
  const area = item.match(/바닥면적의?\s*합계가?\s*([\d,.]+\s*(?:천|만)?)\s*(?:제곱미터|㎡)\s*(미만|이하)/);
  const out: OfficetelLimits = {
    minRoad: road ? Number(road[1]) : undefined,
    relaxRoad: relax ? Number(relax[1]) : undefined,
    maxFloorArea: area && Number.isFinite(num(area[1])) ? num(area[1]) : undefined,
    exclusive: area ? area[2] === "미만" : false,
    item,
  };
  return out.minRoad || out.maxFloorArea ? out : null;
}

/** 토지특성 도로접면(광대로·중로·소로·세로) → 접한 도로 최소 폭(m) */
export function roadSideMinWidth(roadSide: string | null | undefined): number | null {
  if (!roadSide) return null;
  if (/광대/.test(roadSide)) return 25;
  if (/중로/.test(roadSide)) return 12;
  if (/소로/.test(roadSide)) return 8;
  if (/세로/.test(roadSide)) return 0;
  return null;
}
