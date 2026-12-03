/**
 * LH 0.3대 주차특례 입지(도시철도역 출구 또는 대학교 교문 직선거리 500m) 자동 판정용.
 * VWorld 장소검색(bbox 한정)으로 대상지 주변 역 출구·역사·대학교를 찾아 직선거리를 잰다.
 * 역 출구가 검색되면 출구 기준, 없으면 역사 중심점 기준(경계 구간은 '확인 필요').
 * 대학은 주소 대표점 기준이라 교문까지 거리와 다를 수 있어 경계 구간은 '확인 필요'.
 */
export interface NearbyPlace { name: string; distance: number; kind: "exit" | "station" | "university"; address?: string; category?: string }
export interface TransitCheck {
  station: NearbyPlace | null;
  university: NearbyPlace | null;
  /** within: 500m 이내 확인 / borderline: 경계(현장·도면 확인) / outside: 500m 밖 */
  verdict: "within" | "borderline" | "outside" | "unknown";
  basis: string;
  checkedAt: string;
  errors: string[];
  /** 개통 예정역 (레지스트리 + 기준 필지 좌표). 현행 판정(verdict)에는 넣지 않고 별도 표기 */
  planned?: PlannedNearby[];
}
export interface PlannedNearby {
  id: string; name: string; line: string; status: string; distance: number;
  verdict: "within" | "borderline" | "outside";
  anchorAddress: string; anchorBasis: string; openingSummary: string; openingYear?: number;
  timeline: import("../review/planned-stations").PlannedStationSource[];
}

/** 개통 예정역: 레지스트리의 기준 필지를 지번 좌표로 바꿔 직선거리를 잰다. */
export async function checkPlannedStations(x: number, y: number, geocode: (address: string) => Promise<{ x: number; y: number } | null>): Promise<PlannedNearby[]> {
  const { PLANNED_STATIONS, haversine: hv, plannedVerdict } = await import("../review/planned-stations");
  // 1차 거르기: 기준 필지 좌표를 모르면 지오코딩 (캐시)
  const out: PlannedNearby[] = [];
  for (const s of PLANNED_STATIONS) {
    let c = plannedCoordCache.get(s.id) ?? null;
    if (!c) { c = await geocode(s.anchorAddress).catch(() => null); if (c) plannedCoordCache.set(s.id, c); }
    if (!c) continue;
    const d = Math.round(hv(y, x, c.y, c.x));
    if (d > 1500) continue;
    out.push({ id: s.id, name: s.name, line: s.line, status: s.status, distance: d, verdict: plannedVerdict(d), anchorAddress: s.anchorAddress, anchorBasis: s.anchorBasis, openingSummary: s.openingSummary, openingYear: s.openingYear, timeline: s.timeline });
  }
  return out.sort((a, b) => a.distance - b.distance);
}
const plannedCoordCache = new Map<string, { x: number; y: number }>();

/** 500m 이내 충족 · 500~550m(약 50m 여유) '경계 = 검토요망'으로 우선 반영 · 그 밖은 미충족 */
export const TRANSIT_LIMIT = 500;
export const TRANSIT_REVIEW_MARGIN = 50;
export function transitVerdictOf(distance: number): "within" | "borderline" | "outside" {
  return distance <= TRANSIT_LIMIT ? "within" : distance <= TRANSIT_LIMIT + TRANSIT_REVIEW_MARGIN ? "borderline" : "outside";
}

function haversine(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371008.8;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

type VItem = { title?: string; category?: string; point?: { x?: string | number; y?: string | number }; address?: { road?: string; parcel?: string } };

async function searchPlace(query: string, x: number, y: number, radius: number, key: string, domain: string): Promise<VItem[]> {
  const dLat = radius / 111_320;
  const dLon = radius / (111_320 * Math.cos((y * Math.PI) / 180));
  const params = new URLSearchParams({
    service: "search", request: "search", version: "2.0", crs: "EPSG:4326",
    bbox: `${x - dLon},${y - dLat},${x + dLon},${y + dLat}`,
    size: "100", page: "1", query, type: "place", format: "json", errorformat: "json", key, domain,
  });
  const res = await fetch(`https://api.vworld.kr/req/search?${params}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
  const data = await res.json().catch(() => null) as { response?: { status?: string; result?: { items?: VItem[] }; error?: { text?: string } } } | null;
  if (!data?.response) throw new Error(`VWorld 장소검색 HTTP ${res.status}`);
  if (data.response.status === "NOT_FOUND") return [];
  if (data.response.status !== "OK") throw new Error(data.response.error?.text ?? `VWorld 장소검색 ${data.response.status}`);
  return data.response.result?.items ?? [];
}


function nearest(items: VItem[], x: number, y: number, accept: (i: VItem) => NearbyPlace["kind"] | null): NearbyPlace | null {
  let best: NearbyPlace | null = null;
  for (const i of items) {
    const kind = accept(i);
    const px = Number(i.point?.x);
    const py = Number(i.point?.y);
    if (!kind || !Number.isFinite(px) || !Number.isFinite(py)) continue;
    const d = Math.round(haversine(y, x, py, px));
    if (!best || d < best.distance) best = { name: String(i.title ?? ""), distance: d, kind, address: i.address?.road || i.address?.parcel, category: String(i.category ?? "") };
  }
  return best;
}

export async function checkTransit(x: number, y: number, key: string, domain: string): Promise<TransitCheck> {
  const errors: string[] = [];
  const run = (q: string) => searchPlace(q, x, y, 1200, key, domain).catch((e) => { errors.push(`${q}: ${e instanceof Error ? e.message : "검색 실패"}`); return [] as VItem[]; });
  // VWorld 분류: 역사 "철도시설 > 철도/지하철 > 지하철역", 출입구 "도로시설 > 지하철역입구"(예: 가산디지털단지역6번출입구),
  // 대학 "중앙행정기관 > 교육부 > 대학교", 교문 "진출입시설"(예: ○○대학교입구). 상호명에 '역'이 든 가게·버스정류장은 제외.
  // "지하철역" 검색은 제목에 '지하철역'이 없는 KTX·일반철도역(예: 오송역)을 놓치므로 "역"·"철도역"도 함께 검색해 분류로 거른다.
  const [exitItems, metroItems, univItems, stItems, railItems] = await Promise.all([run("출입구"), run("지하철역"), run("대학교"), run("역"), run("철도역")]);
  const stationItems = [...metroItems, ...stItems, ...railItems];
  const exit = nearest([...exitItems, ...stationItems], x, y, (i) => {
    const t = String(i.title ?? ""); const c = String(i.category ?? "");
    return /지하철역입구|역\s*출입구/.test(c) || (/역\s*\d+\s*번\s*출(입)?구$/.test(t) && !/버스|정류장/.test(t + c) && /도로시설|교통|철도/.test(c)) ? "exit" : null;
  });
  const station = nearest(stationItems, x, y, (i) => /철도시설\s*>\s*철도\/지하철\s*>/.test(String(i.category ?? "")) && !/입구|출구|차량기지|신호|변전/.test(String(i.title ?? "") + String(i.category ?? "")) ? "station" : null);
  const gate = nearest(univItems, x, y, (i) => /대학교\s*(입구|정문|후문)$/.test(String(i.title ?? "")) && /진출입/.test(String(i.category ?? "")) ? "university" : null);
  const campus = nearest(univItems, x, y, (i) => /교육부\s*>\s*대학교$|교육부\s*>\s*대학$|>\s*대학교$/.test(String(i.category ?? "")) && !/병원|부속|어린이|유치원|사이버|평생교육|출판|도서관/.test(String(i.title ?? "")) ? "university" : null);
  const university = gate && (!campus || gate.distance <= campus.distance + 300) ? { ...gate, name: gate.name } : campus;
  // 출입구가 검색돼도 다른 역의 출입구일 수 있다 → 역사 중심보다 크게 멀면 역사 기준을 쓴다.
  const stationPick = exit && (!station || exit.distance <= station.distance + 150) ? exit : station ?? exit;
  // 출구 기준 500m 이내 → 충족. 역사 중심점만 있으면 400m 이내 충족·650m 이내 경계.
  // 대학은 주소 대표점 기준이라 400m 이내 충족·700m 이내 경계.
  // 도시철도(지하철·경전철)가 아닌 일반·고속철도 역사(예: KTX 오송역)는 LH '도시철도역' 인정 여부가 불명확 → 500m 이내여도 검토요망
  const generalRail = !!stationPick && stationPick.kind === "station" && !/지하철역|경전철역/.test(stationPick.category ?? "");
  const stationVerdict = !stationPick ? null
    : generalRail && transitVerdictOf(stationPick.distance) === "within" ? "borderline" : transitVerdictOf(stationPick.distance);
  const univIsGate = !!university && /입구|정문|후문/.test(university.name);
  const univVerdict = !university ? null : transitVerdictOf(university.distance);
  const order = ["within", "borderline", "outside"] as const;
  const verdicts = [stationVerdict, univVerdict].filter(Boolean) as Array<(typeof order)[number]>;
  const verdict = verdicts.length ? order.find((v) => verdicts.includes(v))! : errors.length ? "unknown" : "outside";
  const basis = [
    stationPick ? `${stationPick.name} ${stationPick.kind === "exit" ? "출구" : "역사 중심"}까지 직선 ${stationPick.distance}m` + (generalRail ? ` (KTX·일반철도역 — 지하철·경전철이 아니어서 LH 도시철도역 인정 여부 확인 필요)` : "") : "반경 1.2km 내 철도역 없음",
    university ? `${university.name} ${univIsGate ? "" : "대표점"}까지 직선 ${university.distance}m` : "반경 1.2km 내 대학교 없음",
  ].join(" · ");
  return { station: stationPick, university, verdict, basis, checkedAt: new Date().toISOString(), errors };
}

/** LH 매입제외 ④·⑤ 대조용: 대지 주변 위험·혐오·숙박시설 (VWorld 장소검색, 대지 경계 bbox 기준 직선거리) */
export interface NearbyFacility { kind: string; name: string; distance: number; category: string }
export async function checkNearbyFacilities(x: number, y: number, bbox: [number, number, number, number] | null, key: string, domain: string): Promise<NearbyFacility[]> {
  const queries: Array<[string, number, RegExp]> = [
    ["주유소", 80, /주유소|석유/], ["충전소", 80, /충전소|가스/], ["화장장", 600, /화장장|화장터|승화원|연화장|화장시설/], ["사격장", 600, /사격/],
    ["모텔", 60, /숙박|모텔|여관|호텔/], ["호텔", 60, /숙박|모텔|여관|호텔/], ["유흥주점", 60, /유흥|주점|나이트|단란/],
  ];
  const distToSite = (px: number, py: number) => {
    if (!bbox) return haversine(y, x, py, px);
    const cx = Math.min(Math.max(px, bbox[0]), bbox[2]); const cy = Math.min(Math.max(py, bbox[1]), bbox[3]);
    return haversine(cy, cx, py, px);
  };
  const out: NearbyFacility[] = [];
  let failed = 0;
  await Promise.all(queries.map(async ([q, radius, accept]) => {
    const items = await searchPlace(q, x, y, radius + 100, key, domain).catch(() => { failed++; return [] as VItem[]; });
    for (const i of items) {
      const px = Number(i.point?.x), py = Number(i.point?.y);
      const label = String(i.title ?? "") + " " + String(i.category ?? "");
      if (!Number.isFinite(px) || !Number.isFinite(py) || !accept.test(label)) continue;
      // 상호 일부만 일치하는 일반 업소(예: '○○주유소앞 정류장') 제외
      if (/정류장|입구|사거리|교차로/.test(String(i.title ?? ""))) continue;
      const d = Math.round(distToSite(px, py));
      if (d <= radius) out.push({ kind: q, name: String(i.title ?? ""), distance: d, category: String(i.category ?? "") });
    }
  }));
  if (failed === queries.length) throw new Error("VWorld 장소검색 실패");
  const seen = new Set<string>();
  return out.filter((f) => !seen.has(f.name) && Boolean(seen.add(f.name))).sort((a, b) => a.distance - b.distance);
}
