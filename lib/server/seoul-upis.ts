/**
 * 서울도시공간포털(urban.seoul.go.kr) 지구단위계획 획지별 결정내용 조회.
 * 포털 지도가 쓰는 UPIS 공간정보(UPIS_C_UQ162 '건축물 용도·밀도·높이', UPIS_C_UQ161 '지구단위계획구역')를
 * 대상지 좌표로 조회하고, 불허·권장·허용용도 문구는 포털의 결정조서 API에서 원문으로 받는다.
 * 서울시가 결정고시를 도형화한 자료라 고시 반영이 늦을 수 있음 → 작성일(CREATE_DAT)을 함께 돌려준다.
 */
const PORTAL = "https://urban.seoul.go.kr";
const WFS = "http://98.33.2.225:6080/arcgis/rest/services/UPIS/20200526_WFS/MapServer";
const LAYER_FALLBACK: Record<string, number> = { UPIS_C_UQ162: 34, UPIS_C_UQ161: 28 };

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
  portalUrl: string;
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
    decisionDate: (() => { const m = String(zone?.WTNNC_SN ?? "").match(/UTZ(\d{4})(\d{2})(\d{2})/); return m ? `${m[1]}-${m[2]}-${m[3]}` : null; })(),
    portalUrl: `${PORTAL}/view/map/main.html`,
  };
}
