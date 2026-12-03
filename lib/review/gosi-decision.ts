/**
 * 고시문(지구단위계획·산업단지계획 결정조서) 텍스트에서 대상 지번의 가구·획지와
 * 그 가구의 건축물 결정내용(용도·건폐율·용적률·높이·건축선)을 읽는다.
 *
 * 대상 서식 (토지이음 고시문 PDF, pdf.js/pdftotext 줄 단위 텍스트):
 *  - 가구·획지 조서:  "[구분] [가구명] [가구번호 가구면적(기정 변경)] 획지번호 위치(리·동 지번)[ 위치] 면적[ 면적]"
 *      예) "기정 상업4 1 2,257.3 1 연제리 832 589.6"
 *          "5  1,948.8  1,948.8  1  만수리 866  만수리 866  513.7  513.7"
 *  - 건축물 결정조서: 가구명 줄 다음에 "용도 C1 / 건폐율 80% 이하 / 용적률 1,000% 이하 / 높이(층) - / 건축선 …"
 *  - "결정조서(변경없음) : 게재생략" 은 해당 고시에서 내용이 바뀌지 않았다는 뜻 → 이전 고시 값을 그대로 쓴다.
 */

export interface ParcelBlock {
  /** 가구명 (공백 제거, 예: 상업4) */
  label: string;
  /** 가구번호 (예: 5) */
  block: string | null;
  /** 획지번호 (예: 1) */
  lot: string | null;
  /** 획지 면적(㎡) — 변경 열이 있으면 변경값 */
  area: number | null;
  /** 원문 줄 */
  line: string;
}

export interface BuildingRule {
  label: string;
  use: string | null;
  /** 허용·불허 용도 원문 (같은 칸에 적힌 경우) */
  useText: string | null;
  bcr: number | null;
  far: number | null;
  height: string | null;
  setback: string | null;
  lines: string[];
}

const num = (s: string) => Number(s.replace(/,/g, ""));
const clean = (s: string) => s.replace(/[ \t]+/g, " ").replace(/ {2,}/g, "  ").trim();
/** 가구명 토큰: 한글 1~6자(+공백)+숫자, 또는 영문+숫자 (예: 상업 4, 상업4, 단독 1, C1) */
const LABEL = "([가-힣]{1,6}\\s?\\d{1,3}|[A-Z]{1,2}\\d{1,3})";
const AREA = "(\\d{1,3}(?:,\\d{3})*(?:\\.\\d+)|\\d+\\.\\d+)";

function lotMatches(token: string, lot: string) {
  return token.replace(/^산\s*/, "") === lot.replace(/^산\s*/, "");
}

/** 가구·획지 조서에서 대상 지번(리·동 + 지번)의 가구명·가구번호·획지번호를 찾는다. */
export function findParcelBlock(text: string, place: string, lot: string): ParcelBlock | null {
  const lines = text.replace(/\r/g, "").split("\n").map(clean).filter(Boolean);
  let label: string | null = null;
  let block: string | null = null;
  // 한 줄: [구분] [가구명] [가구번호 가구면적 (가구면적)] 획지번호 위치 [위치] 면적 [면적]
  const row = new RegExp(
    `^(?:(?:기정|변경|신설|폐지)\\s+)?(?:${LABEL}\\s+)?(?:(\\d{1,3})\\s+${AREA}\\s+(?:${AREA}\\s+)?)?(\\d{1,3})\\s+([가-힣0-9]+(?:리|동|가|읍|면))\\s+(산?\\s?\\d+(?:-\\d+)?)(?:\\s+[가-힣0-9]+(?:리|동|가|읍|면)\\s+산?\\s?\\d+(?:-\\d+)?)?\\s+${AREA}(?:\\s+${AREA})?\\s*$`,
  );
  for (const line of lines) {
    const m = line.match(row);
    if (!m) {
      // 가구명만 있는 줄 (표 머리가 줄바꿈된 경우)
      const only = line.match(new RegExp(`^(?:(?:기정|변경|신설)\\s+)?${LABEL}$`));
      if (only && /[가-힣]/.test(only[1])) { label = only[1].replace(/\s+/g, ""); block = null; }
      continue;
    }
    const [, lab, blk, , , hoek, ri, lotNo, area1, area2] = m;
    if (lab) { label = lab.replace(/\s+/g, ""); block = null; }
    if (blk) block = blk;
    if (ri === place && lotMatches(lotNo, lot) && label) {
      return { label, block, lot: hoek, area: num(area2 ?? area1), line };
    }
  }
  // 한 줄: "C-4-3 고등동 336-2대 1,079.2" (영문 획지 + 지번(지목) + 면적)
  const row2 = new RegExp(`^(?:(?:기정|변경|신설)\\s+)?([A-Z]{1,2}(?:-?\\d{1,3})(?:-\\d{1,3}){0,2})\\s+${place}\\s*(산?\\s?\\d+(?:-\\d+)?)[가-힣]?\\s+${AREA}`);
  for (const line of lines) {
    const m = line.match(row2);
    if (m && lotMatches(m[2], lot)) return { label: m[1], block: null, lot: m[1], area: num(m[3]), line };
  }
  return findParcelBlockCells(lines, place, lot);
}

/** 영문 획지 토큰 (예: C-4-3, A-1, B2) 또는 한글 가구명 (예: 상업4) */
const CELL_LABEL = /^(?:[A-Z]{1,2}(?:-?\d{1,3})(?:-\d{1,3}){0,2}|[가-힣]{1,6}\s?\d{1,3}(?:-\d{1,3}){0,2})$/;

/**
 * 표 셀이 한 줄씩 끊긴 서식 (HWP 고시문 추출 텍스트):
 *   "C-4-3" / "고등동 336-2대" / "1,079.2"
 * 지번 줄(지목 한 글자 붙을 수 있음) 바로 앞의 획지 토큰을 찾는다.
 */
function findParcelBlockCells(lines: string[], place: string, lot: string): ParcelBlock | null {
  lines = normalizeCells(lines);
  const lotRe = new RegExp(`^${place}\\s*(산?\\s?\\d+(?:-\\d+)?)\\s?[가-힣]?$`);
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(lotRe);
    if (!m || !lotMatches(m[1], lot)) continue;
    let label: string | null = null;
    for (let k = i - 1; k >= Math.max(0, i - 3); k--) {
      if (CELL_LABEL.test(lines[k])) { label = lines[k].replace(/\s+/g, ""); break; }
    }
    if (!label) continue;
    const areaLine = lines[i + 1] ?? "";
    const area = /^\d{1,3}(?:,\d{3})*(?:\.\d+)?$/.test(areaLine) ? num(areaLine) : null;
    return { label, block: null, lot: label, area, line: [label, lines[i], areaLine].join(" ").trim() };
  }
  return null;
}

/** 고시문에 '건축물 결정조서(변경없음) 게재생략'이 있는지 */
export function buildingTableUnchanged(text: string): boolean {
  return /건축물에\s*(?:대한|관한)[\s\S]{0,120}?결\s*정\s*조\s*서\s*\(?\s*변경\s*\n?\s*없음\s*\)?\s*:?\s*:?\s*게재생략/.test(text);
}

/** 건축물 결정조서에서 가구명(예: 상업4)의 용도·건폐율·용적률·높이·건축선을 읽는다. */
export function findBuildingRule(text: string, label: string): BuildingRule | null {
  const lines = text.replace(/\r/g, "").split("\n").map(clean).filter(Boolean);
  const m = label.match(/^([가-힣A-Z]+)\s?(\d+)$/);
  if (!m || /^[A-Z]/.test(label)) return findBuildingRuleCells(lines, label);
  const head = new RegExp(`^(?:(?:기정|변경)\\s+)?${m[1]}\\s?${m[2]}(?![\\d])(?:\\s|$)`);
  const anyHead = new RegExp(`^(?:(?:기정|변경)\\s+)?[가-힣]{1,6}\\s?\\d{1,3}(?![\\d,.])(?:\\s+[①-⑳]|\\s*$)`);
  for (let i = 0; i < lines.length; i++) {
    if (!head.test(lines[i])) continue;
    // 가구·획지 조서 줄(지번·면적이 이어지는 줄)은 제외
    if (/[가-힣]+(?:리|동)\s+\d+.*\d+\.\d/.test(lines[i])) continue;
    const rule: BuildingRule = { label, use: null, useText: null, bcr: null, far: null, height: null, setback: null, lines: [lines[i]] };
    const useBuf: string[] = [];
    let inUse = false;
    for (let j = i + 1; j < Math.min(lines.length, i + 45); j++) {
      const l = lines[j];
      const found = rule.bcr !== null || rule.far !== null || rule.use !== null;
      if (found && anyHead.test(l) && !head.test(l)) break;
      if (/^(?:배치|형태|색채)\b/.test(l)) { inUse = false; continue; }
      const bcr = l.match(/건\s*폐\s*율\s+(\d+(?:\.\d+)?)\s*%\s*이하/);
      if (bcr) { rule.bcr = Number(bcr[1]); rule.lines.push(l); inUse = false; continue; }
      const far = l.match(/용\s*적\s*률\s+([\d,]+(?:\.\d+)?)\s*%\s*이하/);
      if (far) { rule.far = num(far[1]); rule.lines.push(l); continue; }
      const h = l.match(/^높이\S*\s+(.+)$/);
      if (h) { rule.height = h[1].trim(); rule.lines.push(l); continue; }
      const sb = l.match(/^건축선\s+(.+)$/);
      if (sb) { rule.setback = sb[1].trim(); rule.lines.push(l); if (rule.far !== null) break; continue; }
      const use = l.match(/^용도\s+([A-Z]{1,2}\d{0,2}|[가-힣·\s]{2,20})$/);
      if (use && !rule.use) { rule.use = use[1].trim(); rule.lines.push(l); continue; }
      if (/^용도$|^허용$|^불허$/.test(l)) { inUse = true; useBuf.push(l); continue; }
      if (inUse) useBuf.push(l);
    }
    if (useBuf.length) rule.useText = useBuf.join(" ").replace(/\s+/g, " ").trim();
    if (rule.bcr !== null || rule.far !== null) return rule;
  }
  return null;
}

/** 허용·불허 원문에서 공동주택 불허 여부 */
export function apartmentProhibited(useText: string | null): boolean | null {
  return useProhibited(useText, /공동주택|제2호(?!\d)|(?<!단독)임대주택|아파트/);
}
/** 허용·불허 원문에서 오피스텔(업무시설) 불허 여부 */
export function officetelProhibited(useText: string | null): boolean | null {
  return useProhibited(useText, /업무시설|오피스텔|제14호/);
}
function useProhibited(useText: string | null, target: RegExp): boolean | null {
  if (!useText) return null;
  const parts = useText.split(/불\s*허\s*(?:용\s*도)?/);
  const ban = parts[1];
  if (ban === undefined) return null;
  const banText = ban.split(/허\s*용\s*(?:용\s*도)?(?!\s*(?:용\s*도\s*)?외)/)[0];
  // "허용용도 외의 용도" 불허 = 허용 목록(포지티브)에 없으면 불허
  if (/허\s*용\s*용\s*도\s*외/.test(banText)) return !target.test(parts[0].replace(/\([^)]*\)/g, ""));
  return target.test(banText);
}

/** 획지 토큰이 표 머리의 토큰(예: C-4, C-2 ~ C-7, C)에 해당하는지 */
export function labelCovers(token: string, label: string): boolean {
  const t = token.replace(/\s+/g, "");
  const range = t.match(/^([A-Z]{1,2})-?(\d{1,3})[~∼～]\1?-?(\d{1,3})$/);
  const lm = label.match(/^([A-Z]{1,2})-?(\d{1,3})/);
  if (range && lm) return range[1] === lm[1] && Number(lm[2]) >= Number(range[2]) && Number(lm[2]) <= Number(range[3]);
  return label === t || label.startsWith(t + "-");
}
const TOKEN_LINE = /^[A-Z]{1,2}(?:-?\d{1,3}(?:-\d{1,3}){0,2})?(?:\s*[~∼～]\s*[A-Z]{1,2}-?\d{1,3})?$/;
const FIELD = /^(용\s*도|건\s*폐\s*율|용\s*적\s*률|높\s*이(?:\s*및)?(?:\s*층\s*수)?|높\s*이|배\s*치|형\s*태|색\s*채|건\s*축\s*선|공공보행통로|공개공지|대지안의\s*공지|대지의\s*분할|기타사항|및|층\s*수)$/;

/** 표 셀이 한 줄씩 끊긴 건축물 결정조서에서 영문 획지(C-4-3 등)의 결정내용을 읽는다. */
function normalizeCells(src: string[]): string[] {
  const out: string[] = [];
  const FIELD_HEAD = /^(용\s?도|건\s?폐\s?율|용\s?적\s?률|높\s?이\s?및\s?층\s?수|배\s?치|형\s?태|색\s?채|건\s?축\s?선|공공보행통로|공개공지|대지안의\s?공지|대지의\s?분할|기타사항)\s+(.+)$/;
  const TOKEN_HEAD = /^([A-Z]{1,2}(?:-?\d{1,3}(?:-\d{1,3}){0,2})?(?:\s*[~∼～]\s*[A-Z]{1,2}-?\d{1,3})?)\s+(.+)$/;
  const lines = src.filter((l) => !/^--\s*\d+\s*of\s*\d+\s*--$|^-\s*\d+\s*-$|^구분\s*도면$|^번호$|^위\s*치$|^\(가구번호\)\s*구\s*분\s*계\s*획\s*내\s*용$|^[ⅠⅡⅢⅣⅤ]\.\s/.test(l));
  for (let i = 0; i < lines.length; i++) {
    let l = lines[i];
    // "C-2 ~" + "C-7" → "C-2 ~ C-7"
    while (/[~∼～]$/.test(l) && i + 1 < lines.length) l = `${l} ${lines[++i]}`;
    // 한 글자씩 끊긴 머리 ("용" / "도")
    if (/^[가-힣]$/.test(l) && /^[가-힣]$/.test(lines[i + 1] ?? "")) { l = `${l} ${lines[++i]}`; }
    l = l.replace(/^기정\s*-\s*/, "").trim();
    if (!l || l === "-" && out.length && /^기정$/.test(out[out.length - 1])) continue;
    const pieces: string[] = [];
    let rest = l;
    for (let guard = 0; guard < 3; guard++) {
      const f = rest.match(FIELD_HEAD);
      if (f && /^[∙·•\-]|^[A-Z]{1,2}(?:-?\d|\s|$)/.test(f[2]) && !/^용\s?도\s+[A-Z]{1,2}\d{0,2}$/.test(rest)) { pieces.push(f[1]); rest = f[2]; continue; }
      const t = rest.match(TOKEN_HEAD);
      if (t && /^[∙·•\-]|^[A-Z]{1,2}-?\d/.test(t[2]) && !/^[A-Z]{1,2}\d+$/.test(t[1] + t[2])) { pieces.push(t[1]); rest = t[2]; continue; }
      break;
    }
    out.push(...pieces, rest);
  }
  return out;
}

function findBuildingRuleCells(rawLines: string[], label: string): BuildingRule | null {
  const lines = normalizeCells(rawLines);
  for (let i = 0; i < lines.length; i++) {
    if (!/^\d+\.\d+\.?\s/.test(lines[i])) continue;
    // 소절 머리: 토큰 줄 묶음이 '용 도' 앞에 나오고 그중 하나가 대상 획지를 포함
    let j = i + 1;
    const head: string[] = [];
    while (j < lines.length && j < i + 40 && !/^용\s*도$/.test(lines[j]) && !/^\d+\.\d+\.?\s/.test(lines[j])) {
      if (TOKEN_LINE.test(lines[j])) head.push(lines[j]);
      j++;
    }
    if (!/^용\s*도$/.test(lines[j] ?? "") || !head.some((t) => labelCovers(t, label))) continue;
    // 소절 끝까지 필드별로 나누고, 각 필드 안의 토큰 묶음별 구간 중 대상 획지에 해당하는 것만 모은다
    let end = j;
    while (end < lines.length && !/^\d+\.\d+\.?\s|^\d+\.\s|^□/.test(lines[end])) end++;
    const fields = new Map<string, string[]>();
    let field = "용도";
    let tokens: string[] = [];
    let tokenRun = false;
    for (let k = j; k < end; k++) {
      const l = lines[k];
      const f = l.match(FIELD);
      if (f && !/^및$|^층\s*수$/.test(l)) { field = f[1].replace(/\s+/g, "").replace(/^높이.*/, "높이"); tokens = []; tokenRun = false; continue; }
      if (/^및$|^층\s*수$/.test(l)) continue;
      if (TOKEN_LINE.test(l)) { if (!tokenRun) tokens = []; tokens.push(l); tokenRun = true; continue; }
      tokenRun = false;
      if (tokens.length && !tokens.some((t) => labelCovers(t, label))) continue;
      fields.set(field, [...(fields.get(field) ?? []), l]);
    }
    const get = (f: string) => (fields.get(f) ?? []).join(" ").replace(/\s+/g, " ").trim() || null;
    const bcrT = get("건폐율"), farT = get("용적률");
    const bcr = bcrT?.match(/([\d.]+)\s*%\s*이하/);
    const far = farT?.match(/([\d,]+(?:\.\d+)?)\s*%\s*이하/);
    const useText = get("용도");
    const rule: BuildingRule = {
      label, use: null, useText: useText ? `용도 ${useText}` : null,
      bcr: bcr ? Number(bcr[1]) : null, far: far ? num(far[1]) : null,
      height: get("높이"), setback: get("건축선"),
      lines: [lines[i], ...(bcrT ? [`건폐율 ${bcrT}`] : []), ...(farT ? [`용적률 ${farT}`] : [])],
    };
    if (rule.bcr !== null || rule.far !== null) return rule;
  }
  return null;
}

/** 허용용도 원문 → 시설군 이름만 짧게 (예: 근린생활시설, 업무시설, 숙박시설) */
export function summarizeAllowedUses(useText: string | null): string[] {
  if (!useText) return [];
  const allowed = useText.split(/불\s*허\s*(?:용\s*도)?/)[0].replace(/\([^)]*\)/g, "");
  const out: string[] = [];
  for (const m of allowed.matchAll(/제\d+호\s*(?:제\d종\s*)?([가-힣][가-힣\s]{0,14}?시설)/g)) {
    const name = m[1].replace(/\s+/g, " ").trim();
    if (!out.includes(name)) out.push(name);
  }
  if (!out.length) for (const m of allowed.matchAll(/(공동주택|공공건설임대주택|기업형임대주택|근린생활시설|업무시설|공공청사|종교집회장|노외주차장)/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** 건축선 원문 → 대상 획지에 해당하는 선만 한 줄씩 (예: 건축지정선 3m (팔달로 전면 공공공지로부터 후퇴)) */
export function summarizeSetback(setback: string | null, label: string): string[] {
  if (!setback || /^-$/.test(setback.trim())) return [];
  const out: string[] = [];
  for (const m of setback.matchAll(/(건축한계선|건축지정선|벽면한계선|벽면지정선)\s*-?\s*(\d+(?:\.\d+)?\s*m)\s*\(([^)]*)\)/g)) {
    const cond = m[3];
    const only = cond.match(/([A-Z]{1,2}(?:-\d{1,3})+)\s*만\s*해당/);
    if (only && only[1] !== label) continue;
    const except = cond.match(/([A-Z]{1,2}(?:-\d{1,3})+)\s*제외/);
    if (except && except[1] === label) continue;
    out.push(`${m[1]} ${m[2].replace(/\s+/g, "")} (${cond.replace(/,?\s*[A-Z]{1,2}(?:-\d{1,3})+\s*(?:만\s*해당|제외)\)?/g, "").trim()})`);
  }
  if (out.some((x) => x.startsWith("건축지정선")) && /전면부\s*외벽면[^※]*3분의\s*2|2\/3/.test(setback)) out.push("전면 외벽은 건축선 길이의 2/3 이상을 건축지정선에 붙일 것");
  return out;
}
