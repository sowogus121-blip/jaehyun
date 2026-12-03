/**
 * 토지이음(eum.go.kr) 고시정보에서 지구단위계획·정비계획 결정고시를 직접 찾아 읽는다.
 *
 * - 검색: gvGosiList.jsp?zonenm=<검색어(EUC-KR)>&selSggCd=<시군구코드> (최신순 10건/쪽)
 * - 상세: gvGosiDet.jsp?seq=… (고시번호·고시일·담당기관·고시문 본문·첨부파일)
 * - 첨부: POST /web/FileDownload.do (file, gosi=Y, seq) → PDF/HWPX만 본문 추출 (구형 HWP는 링크만)
 *
 * 공식 Open API가 아니라 공식 화면을 읽는 방식이다. 찾은 고시는 "후보"이며 이 필지·획지 적용은 판정하지 않는다.
 */
import { extractDocumentText, parseUploadedDocument, type DocumentCandidate } from "./document-parser";
import { eucKrEncode, parseGosiList, parseGosiDetail, decisionKeywords, pickDecisionRows, type GosiListRow, type GosiDetail } from "../review/eum-shared";
export { eucKrEncode, parseGosiList, parseGosiDetail, decisionKeywords, type GosiListRow, type GosiDetail };


const BASE = "https://www.eum.go.kr";
const UA = "Mozilla/5.0 (compatible; LH-Plan-Lab/0.8; +https://lh-plan-lab.vercel.app)";
const MAX_FILE = 8 * 1024 * 1024;

// 연결 차단·장애 시 같은 인스턴스에서 10분간 재시도하지 않는다(대기시간 단축 + 토지이음 부하 방지).
let downUntil = 0;
let downReason = "";
export function eumUnavailable() { return Date.now() < downUntil ? downReason : null; }

// 토지이음은 짧은 시간에 요청이 몰리면 접속을 일정 시간 차단한다 → 요청을 한 줄로 세우고 간격을 둔다.
let queue: Promise<unknown> = Promise.resolve();
const GAP_MS = 700;
function throttled<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.then(() => new Promise((r) => setTimeout(r, GAP_MS)), () => new Promise((r) => setTimeout(r, GAP_MS)));
  return run;
}

async function timed(url: string, init: RequestInit = {}, ms = 10_000) {
  return throttled(() => timedNow(url, init, ms));
}

async function timedNow(url: string, init: RequestInit = {}, ms = 10_000) {
  if (Date.now() < downUntil) throw new Error(downReason);
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(ms), headers: { "User-Agent": UA, ...(init.headers ?? {}) } });
  } catch (error) {
    // 일시 오류(타임아웃 등)로 오래 막지 않도록 1분만 쉰다
    downUntil = Date.now() + 60_000;
    downReason = "토지이음 서버 연결 불가(일시 차단 또는 장애) · 1분 뒤 자동 재시도" + (error instanceof Error && error.message ? ` [${error.message.slice(0, 80)}]` : "");
    throw new Error(downReason + (error instanceof Error && error.message ? ` [${error.message}]` : ""));
  }
  if (!response.ok) throw new Error(`토지이음 HTTP ${response.status}`);
  return response;
}
async function getHtml(url: string, ms = 10_000) {
  return (await getHtmlWithCookie(url, ms)).html;
}
async function getHtmlWithCookie(url: string, ms = 10_000) {
  const response = await timed(url, {}, ms);
  const headers = response.headers as Headers & { getSetCookie?: () => string[] };
  const cookie = (headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  return { html: new TextDecoder("euc-kr").decode(await response.arrayBuffer()), cookie };
}

export async function searchGosi(keyword: string, sggCd: string | null, pages = 1): Promise<GosiListRow[]> {
  const out: GosiListRow[] = [];
  for (let page = 1; page <= pages; page++) {
    const qs = `zonenm=${eucKrEncode(keyword)}&selSggCd=${sggCd ?? ""}&pageNo=${page}`;
    const rows = parseGosiList(await getHtml(`${BASE}/web/gs/gv/gvGosiList.jsp?${qs}`));
    out.push(...rows);
    if (rows.length < 10) break;
  }
  return out;
}

export function gosiUrl(seq: string) {
  return `${BASE}/web/gs/gv/gvGosiDet.jsp?seq=${seq}`;
}

async function downloadAttachment(seq: string, path: string, cookie = ""): Promise<Uint8Array> {
  if (path.startsWith("/web/ac/DownloadBig.jsp")) {
    const big = await timed(`${BASE}${path}`, { headers: { Referer: gosiUrl(seq), ...(cookie ? { Cookie: cookie } : {}) } }, 30_000);
    const len = Number(big.headers.get("content-length") || 0);
    if (len > MAX_FILE) throw new Error("첨부 용량 제한 초과");
    const bytes = new Uint8Array(await big.arrayBuffer());
    if (bytes.length > MAX_FILE) throw new Error("첨부 용량 제한 초과");
    return bytes;
  }
  // 토지이음 다운로드는 파일 경로를 EUC-KR로 보내야 한다(UTF-8이면 HTTP 500).
  const body = `file=${eucKrEncode(path).replace(/%2F/g, "/")}&gosi=Y&seq=${seq}&mobile_yn=`;
  const response = await timed(`${BASE}/web/FileDownload.do`, {
    method: "POST", body,
    // 첨부 다운로드는 상세 화면 세션(JSESSIONID)이 있어야 500이 나지 않는다.
    headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: gosiUrl(seq), ...(cookie ? { Cookie: cookie } : {}) },
  }, 15_000);
  const length = Number(response.headers.get("content-length") || 0);
  if (length > MAX_FILE) throw new Error("첨부 용량 제한 초과");
  const data = new Uint8Array(await response.arrayBuffer());
  if (data.length > MAX_FILE) throw new Error("첨부 용량 제한 초과");
  return data;
}

// ───────── 대상지 기준 수집 ─────────
export interface EumPlanDocument {
  kind: "district-plan";
  title: string;
  sourceUrl: string;
  landingPage: string | null;
  status: "analyzed" | "link-only" | "failed";
  format: "pdf" | "hwpx" | "xlsx" | "html" | null;
  textLength: number;
  pageCount: number | null;
  preview: string;
  /** 고시문 본문·첨부 추출 텍스트 (근거 부록용, 최대 12,000자) */
  text?: string;
  gosiNo?: string;
  gosiDate?: string | null;
  agency?: string;
  /** 고시문에 대상지 동·지번이 직접 나오는지 */
  siteMention?: boolean;
  attachments?: Array<{ name: string; analyzed: boolean; pages: number | null }>;
  candidates: DocumentCandidate[];
  warnings: string[];
  siteMatchVerified: false;
  applicable: false;
}

export interface EumSearchContext {
  /** PNU 앞 5자리 시군구 코드 */
  sggCd: string | null;
  /** 성남시 분당구 정자동 178-1 → 정자동 / 178-1 */
  dong: string | null;
  lot: string | null;
  /** 지구단위계획 이름 후보 (분당, 판교 … / VWorld 결정명) */
  planNames: string[];
  /** 노후계획도시·정비구역 관련 고시도 찾을지 */
  renewal: boolean;
  /** 시군구 코드 없이 찾을 때 담당기관 필터 (예: 서울특별시, 부천시). 광역시·도 결정 고시는 시군구 코드로 안 걸린다. */
  agencyHints?: string[];
}

const PLAN_TITLE = /지구단위계획|지구단위|시행지침/;
const RENEWAL_TITLE = /특별정비|정비계획|정비구역|노후계획도시/;

/** 목록 행에 대상지 관련도 점수를 매긴다. 0이면 제외. */
export function scoreGosi(row: GosiListRow, ctx: EumSearchContext): number {
  const t = row.title.replace(/\s+/g, "");
  const isPlan = PLAN_TITLE.test(t);
  const isRenewal = ctx.renewal && RENEWAL_TITLE.test(t);
  if (!isPlan && !isRenewal) return 0;
  if (/열람|공람|입안|주민의견/.test(t)) return 0; // 결정 전 공람 공고는 제외
  let score = isPlan ? 10 : 6;
  // 같은 동이라도 다른 지번 고시가 많다: 동 이름만 맞으면 소폭, 동+지번이 맞으면 크게 가점.
  if (ctx.dong && t.includes(ctx.dong.replace(/\s+/g, ""))) score += ctx.lot && new RegExp(`${ctx.dong}(?:산)?${ctx.lot.split("-")[0]}(?:-|번지|$|\\D)`).test(t) ? 30 : 4;
  const names = ctx.planNames.map((n) => n.replace(/\s+/g, "")).filter(Boolean);
  if (names.some((n) => t.includes(n))) score += 15;
  // 다른 이름의 지구단위계획만 다룬 고시(예: 분당 대상지에 '위례 지구단위계획')는 낮춘다.
  const otherPlan = t.match(/([가-힣0-9]{2,12})(?:지구)?지구단위계획/)?.[1];
  if (otherPlan && names.length && !names.some((n) => otherPlan.includes(n) || n.includes(otherPlan)) && !(ctx.dong && t.includes(ctx.dong))) score -= 8;
  if (/결정|변경|지형도면/.test(t)) score += 2;
  // 다른 지번을 명시한 고시(예: '정자동 147번지')는 대상지와 무관할 가능성이 커서 감점.
  if (ctx.dong && ctx.lot && score < 30 && new RegExp(`${ctx.dong}(?:산)?\\d+`).test(t)) score -= 10;
  // 최신 고시 우선 (2016년 이후 1년당 1점, 최대 10점)
  const year = Number(row.date?.slice(0, 4) ?? 0);
  if (year) score += Math.min(10, Math.max(0, year - 2016));
  return Math.max(score, 0);
}

async function analyzeGosi(row: GosiListRow, ctx: EumSearchContext): Promise<EumPlanDocument> {
  const url = gosiUrl(row.seq);
  const base: EumPlanDocument = {
    kind: "district-plan", title: row.title, sourceUrl: url, landingPage: url, status: "link-only", format: "html",
    textLength: 0, pageCount: null, preview: "", candidates: [], warnings: [], gosiNo: row.gosiNo, gosiDate: row.date, agency: row.agency,
    siteMatchVerified: false, applicable: false,
  };
  try {
    const page = await getHtmlWithCookie(url);
    const detail = parseGosiDetail(page.html, row.seq);
    const parts: string[] = [];
    const attachments: NonNullable<EumPlanDocument["attachments"]> = [];
    let pages = 0;
    if (detail.body) parts.push(detail.body);
    // 결정조서·시행지침·고시문 PDF/HWPX 우선, 지형도면(도면)은 뒤로. 최대 2개.
    const files = detail.attachments
      .filter((a) => ["pdf", "hwpx"].includes(a.ext))
      .sort((a, b) => Number(/조서|지침|고시문|결정/.test(b.name)) - Number(/조서|지침|고시문|결정/.test(a.name)) || Number(/도면|고시도/.test(a.name)) - Number(/도면|고시도/.test(b.name)))
      .slice(0, 1);
    for (const file of files) {
      try {
        const data = await downloadAttachment(row.seq, file.path, page.cookie);
        const magicOk = file.ext === "pdf" ? data[0] === 0x25 && data[1] === 0x50 : data[0] === 0x50 && data[1] === 0x4b;
        if (!magicOk) throw new Error("첨부 형식 불일치");
        const parsed = await extractDocumentText(data, file.ext as "pdf" | "hwpx", 8_000);
        if (parsed.text) parts.push(`[첨부: ${file.name}]\n${parsed.text}`);
        pages += parsed.pageCount ?? 0;
        attachments.push({ name: file.name, analyzed: parsed.text.length > 0, pages: parsed.pageCount });
      } catch (error) {
        attachments.push({ name: file.name, analyzed: false, pages: null });
        base.warnings.push(`${file.name}: ${error instanceof Error ? error.message : "첨부 분석 실패"}`);
      }
    }
    for (const other of detail.attachments.filter((a) => !files.includes(a))) attachments.push({ name: other.name, analyzed: false, pages: null });
    const text = parts.join("\n\n").slice(0, 12_000);
    const analysis = text ? await parseUploadedDocument(new File([text], "gosi.txt")) : null;
    const compact = text.replace(/\s+/g, "");
    const siteMention = !!(ctx.dong && compact.includes(ctx.dong.replace(/\s+/g, "")) && (!ctx.lot || compact.includes(ctx.lot)));
    return {
      ...base,
      title: detail.title || row.title,
      gosiNo: detail.gosiNo || row.gosiNo,
      gosiDate: detail.date ?? row.date,
      agency: detail.agency || row.agency,
      status: text ? "analyzed" : "link-only",
      format: files.length && attachments.some((a) => a.analyzed) ? (files[0].ext as "pdf" | "hwpx") : "html",
      textLength: text.length,
      pageCount: pages || null,
      preview: text.slice(0, 500),
      text,
      siteMention,
      attachments,
      candidates: analysis?.candidates.slice(0, 25) ?? [],
      warnings: [
        ...base.warnings,
        siteMention ? "고시문에 대상지 지번이 직접 기재됨 · 결정내용 확인" : "토지이음 공식 고시 · 대상 필지·획지 포함 여부는 결정도로 확인",
        ...(detail.attachments.some((a) => a.ext === "hwp") ? ["구형 HWP 첨부는 자동 분석 불가 · 토지이음에서 열람"] : []),
      ],
    };
  } catch (error) {
    return { ...base, status: "failed", warnings: [error instanceof Error ? error.message.slice(0, 200) : "고시 조회 실패"] };
  }
}

/**
 * 대상지 시군구의 지구단위계획(+노후계획도시·정비) 결정고시를 토지이음에서 찾아 최대 limit건 분석한다.
 * 검색어: 지구단위 / 동 이름 / 계획 이름(분당 등) / (노후계획도시면) 특별정비
 */
async function inBatches<T, R>(items: T[], size: number, fn: (item: T, index: number) => Promise<R>): Promise<PromiseSettledResult<R>[]> {
  const out: PromiseSettledResult<R>[] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(...await Promise.allSettled(items.slice(i, i + size).map((item, k) => fn(item, i + k))));
  }
  return out;
}

const resultCache = new Map<string, { at: number; value: { documents: EumPlanDocument[]; errors: string[] } }>();

export async function collectEumPlanDocuments(ctx: EumSearchContext, limit = 2): Promise<{ documents: EumPlanDocument[]; errors: string[] }> {
  const key = JSON.stringify([ctx.sggCd, ctx.dong, ctx.lot, ctx.planNames, ctx.renewal, ctx.agencyHints, limit]);
  const hit = resultCache.get(key);
  if (hit && Date.now() - hit.at < 6 * 3600_000) return hit.value;
  const down = eumUnavailable();
  if (down) return { documents: [], errors: [down] };
  const value = await collectEumPlanDocumentsUncached(ctx, limit);
  if (value.documents.length) resultCache.set(key, { at: Date.now(), value });
  return value;
}

async function collectEumPlanDocumentsUncached(ctx: EumSearchContext, limit: number): Promise<{ documents: EumPlanDocument[]; errors: string[] }> {
  const hints = (ctx.agencyHints ?? []).filter(Boolean);
  // 요청 수를 최소화: 시군구 '지구단위' 1쪽 + 계획명(또는 동) 1회 + (노후계획도시면) '특별정비' 1회
  const name = ctx.planNames[0] ?? ctx.dong;
  const searches: Array<{ keyword: string; sgg: string | null; pages: number }> = [
    { keyword: "지구단위", sgg: ctx.sggCd, pages: 1 },
    ...(name ? [{ keyword: name, sgg: hints.length ? null : ctx.sggCd, pages: 1 }] : []),
    ...(ctx.renewal ? [{ keyword: "특별정비", sgg: ctx.sggCd, pages: 1 }] : []),
  ];
  const settled = await inBatches(searches, 1, (q) => searchGosi(q.keyword, q.sgg, q.pages).then((rows) =>
    q.sgg ? rows : rows.filter((r) => hints.some((h) => r.agency.includes(h)))));
  const errors = [...new Set(settled.flatMap((s) => s.status === "rejected" ? [(s.reason instanceof Error ? s.reason.message : "토지이음 고시 검색 실패").replace(/\s*\[.*\]$/, "")] : []))];
  const rows = new Map<string, GosiListRow>();
  for (const s of settled) if (s.status === "fulfilled") for (const r of s.value) rows.set(r.seq, r);
  const seenNo = new Set<string>();
  const ranked = [...rows.values()]
    .map((r) => ({ r, score: scoreGosi(r, ctx) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || Number(b.r.seq) - Number(a.r.seq))
    // 같은 고시번호가 담당부서별로 중복 등록되는 경우가 있다.
    .filter((x) => { const key = x.r.gosiNo.replace(/\s+/g, "") || x.r.seq; if (seenNo.has(key)) return false; seenNo.add(key); return true; })
    .slice(0, limit);
  const documents: EumPlanDocument[] = [];
  for (const x of ranked) documents.push(await analyzeGosi(x.r, ctx));
  return { documents, errors };
}

/** 고시 한 건의 본문·첨부(PDF/HWPX/HWP)에서 검색어가 든 줄을 찾는다 (원문 대조·예정역 확인용). */
export async function grepGosi(seq: string, pattern: RegExp, maxFiles = 3): Promise<{ title: string; gosiNo: string; date: string | null; attachments: string[]; hits: Array<{ file: string; line: string }>; errors: string[] }> {
  const page = await getHtmlWithCookie(gosiUrl(seq), 15_000);
  const detail = parseGosiDetail(page.html, seq);
  const hits: Array<{ file: string; line: string }> = [];
  const errors: string[] = [];
  const scan = (file: string, text: string) => { for (const line of text.split(/\n/)) if (pattern.test(line)) hits.push({ file, line: line.trim().slice(0, 300) }); };
  scan("본문", detail.body);
  const { extractHwpText } = await import("./hwp");
  for (const a of detail.attachments.filter((x) => ["pdf", "hwpx", "hwp"].includes(x.ext)).slice(0, maxFiles)) {
    try {
      const data = await downloadAttachment(seq, a.path, page.cookie);
      const text = a.ext === "hwp" ? await extractHwpText(data) : (await extractDocumentText(data, a.ext as "pdf" | "hwpx", 400_000)).text;
      scan(a.name, text);
    } catch (e) { errors.push(`${a.name}: ${e instanceof Error ? e.message : "실패"}`); }
  }
  return { title: detail.title, gosiNo: detail.gosiNo, date: detail.date, attachments: detail.attachments.map((a) => a.name), hits: hits.slice(0, 120), errors };
}

export async function listDecisionGosi(keywords: string[], pages = 3): Promise<GosiListRow[]> {
  const rows = new Map<string, GosiListRow>();
  for (const kw of keywords.slice(0, 3)) {
    try { for (const r of await searchGosi(kw, null, pages)) rows.set(r.seq, r); } catch { /* 다음 검색어 */ }
  }
  return pickDecisionRows([...rows.values()]);
}

export interface GosiScanResult {
  seq: string; gosiNo: string; title: string; date: string | null; url: string;
  parcel: import("../review/gosi-decision").ParcelBlock | null;
  rule: import("../review/gosi-decision").BuildingRule | null;
  /** 건축물 결정조서 '변경없음 게재생략' */
  ruleUnchanged: boolean;
  /** 고시문에 대상 리·동 이름이 나오는지 (같은 계획인지 판단용) */
  placeMention: boolean;
  errors: string[];
}

const scanCache = new Map<string, { at: number; value: GosiScanResult }>();

export async function scanGosiForParcel(seq: string, place: string, lot: string, label: string | null): Promise<GosiScanResult> {
  const key = [seq, place, lot, label].join("|");
  const hit = scanCache.get(key);
  if (hit && Date.now() - hit.at < 12 * 3600_000) return hit.value;
  const { findParcelBlock, findBuildingRule, buildingTableUnchanged } = await import("../review/gosi-decision");
  const page = await getHtmlWithCookie(gosiUrl(seq), 15_000);
  const detail = parseGosiDetail(page.html, seq);
  const errors: string[] = [];
  const texts: string[] = [detail.body];
  const { extractHwpText } = await import("./hwp");
  const files = detail.attachments
    .filter((a) => ["pdf", "hwpx", "hwp"].includes(a.ext) && (/고시문|조서|지침/.test(a.name) || !/도면|고시도|위치도|계획도|결정도|조감도/.test(a.name)))
    .sort((a, b) => Number(/고시문|조서|지침|결정/.test(b.name)) - Number(/고시문|조서|지침|결정/.test(a.name)))
    .slice(0, 3);
  for (const a of files) {
    try {
      const data = await downloadAttachment(seq, a.path, page.cookie);
      texts.push(a.ext === "hwp" ? await extractHwpText(data) : (await extractDocumentText(data, a.ext as "pdf" | "hwpx", 2_000_000)).text);
    } catch (e) { errors.push(`${a.name}: ${e instanceof Error ? e.message : "실패"}`); }
  }
  const text = texts.join("\n");
  const parcel = findParcelBlock(text, place, lot);
  const useLabel = label ?? parcel?.label ?? null;
  const value: GosiScanResult = {
    seq, gosiNo: detail.gosiNo, title: detail.title, date: detail.date, url: gosiUrl(seq),
    parcel, rule: useLabel ? findBuildingRule(text, useLabel) : null, ruleUnchanged: buildingTableUnchanged(text),
    placeMention: text.replace(/\s+/g, "").includes(place), errors,
  };
  if (!errors.length) scanCache.set(key, { at: Date.now(), value });
  return value;
}
