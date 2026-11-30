/**
 * 서울도시공간포털(urban.seoul.go.kr) 지구단위계획 획지별 결정내용 조회.
 * 포털 지도가 쓰는 UPIS 공간정보(UPIS_C_UQ162 '건축물 용도·밀도·높이', UPIS_C_UQ161 '지구단위계획구역')를
 * 대상지 좌표로 조회하고, 불허·권장·허용용도 문구는 포털의 결정조서 API에서 원문으로 받는다.
 * 서울시가 결정고시를 도형화한 자료라 고시 반영이 늦을 수 있음 → 작성일(CREATE_DAT)을 함께 돌려준다.
 */
const PORTAL = "https://urban.seoul.go.kr";
const WFS = "http://98.33.2.225:6080/arcgis/rest/services/UPIS/20200526_WFS/MapServer";
const LAYER_FALLBACK: Record<string, number> = { UPIS_C_UQ162: 34, UPIS_C_UQ161: 28, LP_PA_CBND: 1, UPIS_C_UQ163_AS: 30, UPIS_C_UQ163_LM: 31, UPIS_C_UQ163_WA: 32, UPIS_C_UQ163_WS: 33, UPIS_C_UQ166_LM: 38 };

export interface SeoulPlanLot {
  zoneName: string | null;        // 지구단위계획구역 명
  presentSn: string;
  restrictN: string;
  stanFar: string | null; permitFar: string | null; maxFar: string | null;
  bcr: string | null; top: string | null; lowest: string | null;
  maxSite: string | null; minSite: string | null;
  nonuseCode: string | null; encuseCode: string | null; permissionCode: string | null; designCode: string | null;
  nonuseText: string | null; encuseText: string | null; permissionText: string | null; designText: string | null;
  dataDate: string | null;        // 도형 작성일
  decisionDate: string | null;    // 결정조서 일자 (WTNNC_SN의 날짜)
  planCode: string | null;        // PL001 일반 · PL002 획지단위개발 등
  restrictDate?: string | null;   // 획지 결정내용 도형 갱신일 (RESTRICT_N의 날짜)
  lines?: SeoulLotLines | null;   // 대지 경계에 걸친 건축한계선·지정선·벽면선·차량출입불허구간
  recentBulkGosi?: Array<{ no: string; date: string; title: string }>; // 큐레이션 목록에 없는 최근 서울시 일괄고시
  planRules?: SeoulPlanTextRules | null; // 결정고시문 시행지침의 임대주택·한시 용적률 완화 규칙
  portalUrl: string;
}

export interface SeoulLotLine { kind: "건축한계선" | "건축지정선" | "벽면한계선" | "벽면지정선"; distance: number | null; length: number }
export interface SeoulLotLines {
  siteArea: number;                 // 도형상 대지면적
  perimeter: number;
  lines: SeoulLotLine[];            // 대지 경계를 따라 걸친 길이(m)와 후퇴거리(m)
  noVehicleLength: number;          // 차량출입불허구간이 대지 경계에 걸친 길이(m)
  setbackLoss: number;              // Σ 후퇴거리 × 길이 (㎡) — 건축 가능 면적에서 빠지는 면적(모서리 중복 무시)
}

let layerIds: Record<string, number> | null = null;
const timed = (url: string, init: RequestInit = {}, ms = 10_000) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(ms) });
const proxied = (url: string) => `${PORTAL}/proxy/proxy.jsp?${url}`;
const clean = (v: unknown) => { const s = typeof v === "string" ? v.trim() : v == null ? "" : String(v); return s ? s : null; };

async function layers(): Promise<Record<string, number>> {
  if (layerIds) return layerIds;
  try {
    const j = await (await timed(proxied(`${WFS}?f=json`))).json() as { layers?: Array<{ id: number; name: string }> };
    const map: Record<string, number> = {};
    for (const l of j.layers ?? []) map[l.name] = l.id;
    if (map.UPIS_C_UQ162 !== undefined) { layerIds = map; return map; }
  } catch { /* 고정 id 사용 */ }
  return LAYER_FALLBACK;
}

async function queryPoint(layer: number, lon: number, lat: number): Promise<Array<Record<string, unknown>>> {
  const u = `${WFS}/${layer}/query?where=1%3D1&geometry=${lon}%2C${lat}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=*&returnGeometry=false&f=json`;
  const r = await timed(proxied(u));
  if (!r.ok) throw new Error(`서울도시공간포털 HTTP ${r.status}`);
  const j = await r.json() as { features?: Array<{ attributes: Record<string, unknown> }>; error?: { message?: string } };
  if (j.error) throw new Error(`서울도시공간포털: ${j.error.message ?? "조회 오류"}`);
  return (j.features ?? []).map((f) => f.attributes);
}

async function explain(kind: "getNonuse" | "getEncuse" | "getPermission" | "getDesignation", presentSn: string, typeCode: string | null): Promise<string | null> {
  if (!typeCode) return null;
  try {
    const r = await timed(`${PORTAL}/dstplan/${kind}.json`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8" }, body: `presentSn=${encodeURIComponent(presentSn)}&typeCode=${encodeURIComponent(typeCode)}` });
    if (!r.ok) return null;
    const j = await r.json() as { useExplanation?: string | null };
    return clean(j?.useExplanation);
  } catch { return null; }
}

/** 대상지 좌표(WGS84)에 걸린 지구단위계획 획지 결정내용. 없으면 null(도형 미구축 또는 구역 밖) */
export async function querySeoulDistrictPlan(lon: number, lat: number): Promise<SeoulPlanLot | null> {
  const ids = await layers();
  const [lots, zones] = await Promise.all([queryPoint(ids.UPIS_C_UQ162 ?? 34, lon, lat), queryPoint(ids.UPIS_C_UQ161 ?? 28, lon, lat).catch(() => [])]);
  const a = lots[0];
  if (!a) return null;
  const presentSn = String(a.PRESENT_SN ?? "").trim();
  const zone = zones.find((z) => String(z.PRESENT_SN ?? "").trim() === presentSn) ?? zones[0];
  const code = (k: string) => clean(a[k]);
  const [nonuseText, encuseText, permissionText, designText] = await Promise.all([
    explain("getNonuse", presentSn, code("NONUSE")), explain("getEncuse", presentSn, code("ENCUSE")),
    explain("getPermission", presentSn, code("PERMISSION")), explain("getDesignation", presentSn, code("DESIGN")),
  ]);
  const created = typeof a.CREATE_DAT === "number" ? new Date(a.CREATE_DAT).toISOString().slice(0, 10) : null;
  return {
    zoneName: clean(zone?.DGM_NM) ?? clean(zone?.ZONE_NM) ?? null,
    presentSn, restrictN: String(a.RESTRICT_N ?? ""),
    stanFar: code("STANFARA"), permitFar: code("PERMITFARA"), maxFar: code("MAXFARA"),
    bcr: code("BDTLDR"), top: code("TOP"), lowest: code("LOWEST"),
    maxSite: code("MXMMBLDSTE"), minSite: code("MUMMBLDSTE"),
    nonuseCode: code("NONUSE"), encuseCode: code("ENCUSE"), permissionCode: code("PERMISSION"), designCode: code("DESIGN"),
    nonuseText, encuseText, permissionText, designText,
    dataDate: created, planCode: code("PLAN_CODE"),
    restrictDate: (() => { const m = String(a.RESTRICT_N ?? "").match(/(20\d{2})(\d{2})(\d{2})\d{4}$/); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; })(),
    decisionDate: (() => { const m = String(zone?.WTNNC_SN ?? "").match(/UTZ(\d{4})(\d{2})(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; })(),
    portalUrl: `${PORTAL}/view/map/main.html`,
  };
}

type Ring = number[][];
const LINE_LAYERS: Array<[string, SeoulLotLine["kind"]]> = [["UPIS_C_UQ163_LM", "건축한계선"], ["UPIS_C_UQ163_AS", "건축지정선"], ["UPIS_C_UQ163_WA", "벽면한계선"], ["UPIS_C_UQ163_WS", "벽면지정선"]];

async function queryJson(url: string, body?: URLSearchParams) {
  const r = await timed(proxied(url), body ? { method: "POST", body, headers: { "Content-Type": "application/x-www-form-urlencoded" } } : {});
  if (!r.ok) throw new Error(`서울도시공간포털 HTTP ${r.status}`);
  return await r.json() as { features?: Array<{ attributes: Record<string, unknown>; geometry?: { rings?: Ring[]; paths?: Ring[] } }>; error?: { message?: string } };
}

const segDist = (p: number[], a: number[], b: number[]) => {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L2)) : 0;
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};
/** 선형 도형 중 대지 경계에서 tol(m) 이내를 지나는 길이 */
export function lengthAlongBoundary(paths: Ring[], ring: Ring, tol = 3): number {
  let len = 0;
  for (const path of paths) for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], b = path[i + 1], seg = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(seg));
    for (let k = 0; k < n; k++) {
      const p = [a[0] + (b[0] - a[0]) * (k + 0.5) / n, a[1] + (b[1] - a[1]) * (k + 0.5) / n];
      let best = Infinity;
      for (let j = 0; j + 1 < ring.length; j++) best = Math.min(best, segDist(p, ring[j], ring[j + 1]));
      if (best <= tol) len += seg / n;
    }
  }
  return len;
}
const ringArea = (r: Ring) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;

/** 대지(PNU) 경계에 걸친 지구단위계획 건축선·차량출입불허구간 (EPSG:5186, m 단위) */
export async function querySeoulLotLines(pnu: string): Promise<SeoulLotLines | null> {
  const ids = await layers();
  const cbnd = ids.LP_PA_CBND ?? 1;
  const parcel = await queryJson(`${WFS}/${cbnd}/query?where=${encodeURIComponent(`PNU='${pnu.replace(/[^0-9]/g, "")}'`)}&outFields=PNU&returnGeometry=true&outSR=5186&f=json`);
  const ring = parcel.features?.[0]?.geometry?.rings?.[0];
  if (!ring) return null;
  const geometry = JSON.stringify({ rings: [ring], spatialReference: { wkid: 5186 } });
  // 포털 프록시는 서버발 POST 본문을 넘기지 않음 → GET (좌표는 소수 2자리로 줄여 URL 길이 제한)
  const g = JSON.stringify({ rings: [ring.map((p) => [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100])], spatialReference: { wkid: 5186 } });
  void geometry;
  const near = (layer: number) => queryJson(`${WFS}/${layer}/query?${new URLSearchParams({ geometry: g, geometryType: "esriGeometryPolygon", inSR: "5186", outSR: "5186", spatialRel: "esriSpatialRelIntersects", distance: "2", units: "esriSRUnit_Meter", outFields: "*", returnGeometry: "true", f: "json" })}`)
    .then((j) => j.features ?? []).catch(() => []);
  const lines: SeoulLotLine[] = [];
  for (const [name, kind] of LINE_LAYERS) {
    const id = ids[name]; if (id === undefined) continue;
    for (const f of await near(id)) {
      const length = lengthAlongBoundary(f.geometry?.paths ?? [], ring);
      if (length < 1) continue;
      const d = Number(f.attributes.DGM_LT);
      lines.push({ kind, distance: Number.isFinite(d) && d > 0 && d < 20 ? d : null, length: Math.round(length * 10) / 10 });
    }
  }
  const noVehicle = ids.UPIS_C_UQ166_LM !== undefined ? await near(ids.UPIS_C_UQ166_LM) : [];
  const noVehicleLength = Math.round(noVehicle.reduce((s, f) => s + lengthAlongBoundary(f.geometry?.paths ?? [], ring), 0) * 10) / 10;
  const perimeter = ring.reduce((s, p, i) => i ? s + Math.hypot(p[0] - ring[i - 1][0], p[1] - ring[i - 1][1]) : 0, 0);
  const setbackLoss = Math.round(lines.filter((l) => l.kind === "건축한계선" || l.kind === "건축지정선").reduce((s, l) => s + (l.distance ?? 0) * l.length, 0));
  return { siteArea: Math.round(ringArea(ring) * 10) / 10, perimeter: Math.round(perimeter * 10) / 10, lines, noVehicleLength, setbackLoss };
}

/** 서울도시공간포털 결정고시 목록에서 'N개 지구단위계획' 일괄고시 (큐레이션 이후 새 고시 감지용) */
export async function queryRecentSeoulBulkGosi(known: string[], since: string): Promise<Array<{ no: string; date: string; title: string }>> {
  const out = new Map<string, { no: string; date: string; title: string }>();
  for (const kw of ["개 지구단위계획", "개 구역"]) {
    try {
      const r = await timed(`${PORTAL}/ntfc/getNtfcList.json`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keywordList: [kw], pageNo: 1, pageSize: 30 }) });
      if (!r.ok) continue;
      const j = await r.json() as { content?: Array<{ noticeCode?: string; noticeNo?: string; noticeDate?: string; title?: string }> };
      for (const v of j.content ?? []) {
        const date = (v.noticeDate ?? "").slice(0, 10);
        if (!v.noticeNo || !/^11000/.test(v.noticeCode ?? "") || date < since || known.includes(v.noticeNo)) continue;
        if (!/\d+\s*개/.test(v.title ?? "")) continue;
        out.set(v.noticeNo, { no: v.noticeNo, date, title: (v.title ?? "").replace(/\s+/g, " ").trim() });
      }
    } catch { /* 목록 조회 실패는 무시 */ }
  }
  return [...out.values()];
}

/** 결정고시문(시행지침 포함)에서 읽는 용적률 완화 규칙 */
export interface SeoulPlanTextRules {
  /** "임대주택: 허용용적률 + 조례용적률 X 0.2 이내" — 임대의무기간별 조례용적률 대비 가산율(%) */
  rentRates: Array<{ years: number; pct: number }>;
  /** 도시계획조례 제51조제2항제9호(소규모 건축물 한시 완화): +N%p 이내 */
  tempPlus: number | null;
  tempUntil: string | null;
  source: { title: string; url: string; noticeCode: string } | null;
}

export function parsePlanTextRules(text: string): Omit<SeoulPlanTextRules, "source"> {
  const t = text.replace(/\s+/g, " ");
  const rentRates: SeoulPlanTextRules["rentRates"] = [];
  if (/허용\s*용적률\s*\+\s*조례\s*용적률\s*[Xx×]\s*0?\.\d+/.test(t)) {
    for (const m of t.matchAll(/임대의무기간\s*(\d+)\s*년\s*이상\s*(\d+(?:\.\d+)?)\s*%/g)) {
      const years = Number(m[1]), pct = Number(m[2]);
      if (!rentRates.some((r) => r.years === years)) rentRates.push({ years, pct });
    }
    if (!rentRates.length) { const m = t.match(/조례\s*용적률\s*[Xx×]\s*(0?\.\d+)/); if (m) rentRates.push({ years: 0, pct: Number(m[1]) * 100 }); }
    rentRates.sort((a, b) => b.pct - a.pct);
  }
  const tm = t.match(/제\s*51\s*조\s*제\s*2\s*항\s*제\s*9\s*호[^+]{0,80}\+\s*(\d+)\s*%\s*p/);
  const until = t.match(/한시적\s*완화\s*[:：]?\s*[‘'’]?(\d{2,4})\.\s*(\d{1,2})\.\s*(\d{1,2})/);
  return {
    rentRates,
    tempPlus: tm ? Number(tm[1]) : null,
    tempUntil: until ? `${until[1].length === 2 ? "20" + until[1] : until[1]}-${until[2].padStart(2, "0")}-${until[3].padStart(2, "0")}` : null,
  };
}

/** 지구단위계획구역 이름으로 서울도시공간포털 결정고시 PDF를 찾아 완화 규칙을 읽는다 (최근 서울시 결정 우선) */
export async function querySeoulPlanTextRules(zoneName: string, extract: (data: Uint8Array) => Promise<string>): Promise<SeoulPlanTextRules | null> {
  const kw = zoneName.replace(/지구단위계획(구역)?/g, "").trim();
  if (kw.length < 2) return null;
  const r = await timed(`${PORTAL}/ntfc/getNtfcList.json`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keywordList: [kw], pageNo: 1, pageSize: 20 }) });
  if (!r.ok) return null;
  const j = await r.json() as { content?: Array<{ noticeCode?: string; tnNtfcImage?: { aImageName?: string; aImagePath?: string } | null }> };
  const docs = (j.content ?? []).filter((c) => c.noticeCode && /\.pdf$/i.test(c.tnNtfcImage?.aImageName ?? ""))
    // 서울시 결정(11000…·서울특별시_제…)이 시행지침 전문을 담고, 구 경미변경 고시는 짧다 → 서울시 결정을 먼저
    .sort((a, b) => Number(/서울특별시/.test(b.tnNtfcImage!.aImageName!)) - Number(/서울특별시/.test(a.tnNtfcImage!.aImageName!)) || (b.noticeCode! > a.noticeCode! ? 1 : -1));
  for (const d of docs.slice(0, 2)) {
    const url = `${PORTAL}/${d.tnNtfcImage!.aImagePath}/${encodeURIComponent(d.tnNtfcImage!.aImageName!)}`;
    try {
      const res = await timed(url, {}, 20_000);
      if (!res.ok) continue;
      const text = await extract(new Uint8Array(await res.arrayBuffer()));
      const rules = parsePlanTextRules(text);
      if (rules.rentRates.length || rules.tempPlus) return { ...rules, source: { title: d.tnNtfcImage!.aImageName!.replace(/\.pdf$/i, ""), url, noticeCode: d.noticeCode! } };
    } catch { /* 다음 문서 */ }
  }
  return null;
}
