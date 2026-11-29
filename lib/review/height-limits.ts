/**
 * 높이 제한 종합: 계획 높이 · 대공방어협조구역 · 비행안전구역을 지반고 기준 '지상 높이'로 환산해 가장 낮은 값을 찾는다.
 *
 * 근거
 * - 군사기지 및 군사시설 보호법 제10조제1항제2호: 비행안전구역 제2~6구역은 그 구역의 표면높이 이상 건축 금지
 * - 같은 조 제2항: 전술 제3·5·6구역, 지원 제4·5구역은 지표면으로부터 45m 이내는 표면높이를 넘어도 설치 가능
 * - 같은 법 별표 1 제1호다목: 전술 제3구역(접근수평표면) = 기본표면 양 끝으로부터 152m 높이
 *   제1호마목: 전술 제5구역(내부수평표면) = 기본표면 중심선 최고점 + 45m
 * - 같은 법 시행령 제13조제4항·법 제13조제2항제2호: 대공방어협조구역은 고시 높이(위탁고도) 이상 건축 시 협의
 * 지반고는 수치표고모델(Copernicus DEM 90m) 추정값이라 ±수 m 오차가 있다.
 */
export interface AirBase { id: string; name: string; lat: number; lon: number; basicEndElev: number; centerlineMaxElev: number; source: string; sourceUrl: string }

/** 항공정보간행물(AIP) 활주로 표고 — 기본표면 양끝 표고는 활주로 시단 표고 중 낮은 값(보수적) */
export const AIR_BASES: AirBase[] = [
  {
    id: "K-16", name: "서울공항(K-16)", lat: 37.4458, lon: 127.1139,
    basicEndElev: 20.8,        // RWY19 THR 68.1ft · RWY20 THR 68.4ft (북측 끝)
    centerlineMaxElev: 28.4,   // RWY02 THR 93.2ft
    source: "국토교통부 항공정보간행물(AIP) RKSM AD 2.12 (2026-02-18 AIRAC)",
    sourceUrl: "https://aim.koca.go.kr/eaipPub/Package/2026-02-18-AIRAC/html/eAIP/KR-AD-2.RKSM-en-GB.html",
  },
];

const R = 6371000;
export function distanceM(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** "대공방어협조구역(위탁고도:해발163m(지반+건축+옥탑 등))" → 163 */
export function parseAirDefenseAmsl(text: string | null | undefined): number | null {
  const m = (text ?? "").replace(/\s+/g, "").match(/대공방어협조구역\(?[^)]*?위탁고도[:：]?해발(\d+(?:\.\d+)?)m/);
  return m ? Number(m[1]) : null;
}

/** "비행안전제3구역(전술)" → { zone: 3, kind: "전술" } */
export function parseFlightSafety(text: string | null | undefined): { zone: number; kind: "전술" | "지원" | "헬기" } | null {
  const m = (text ?? "").replace(/\s+/g, "").match(/비행안전제(\d)구역\((전술|지원|헬기)/);
  return m ? { zone: Number(m[1]), kind: m[2] as "전술" | "지원" | "헬기" } : null;
}

export interface HeightLimit { label: string; aboveGround: number | null; detail: string; verified: boolean }

export function flightSafetyLimit(fs: { zone: number; kind: string }, site: { lat: number; lon: number } | null, ground: number | null): HeightLimit {
  const floor45 = (fs.kind === "전술" && [3, 5, 6].includes(fs.zone)) || (fs.kind === "지원" && [4, 5].includes(fs.zone));
  const label = `비행안전 제${fs.zone}구역(${fs.kind})`;
  const base = site ? AIR_BASES.map((b) => ({ b, d: distanceM(site, b) })).sort((x, y) => x.d - y.d)[0] : null;
  const near = base && base.d < 25000 ? base.b : null;
  let surface: number | null = null, how = "";
  if (fs.kind === "전술" && fs.zone === 3 && near) { surface = near.basicEndElev + 152; how = `접근수평표면 = 기본표면 끝 표고 ${near.basicEndElev}m + 152m = 해발 ${round(surface)}m (${near.name})`; }
  if (fs.kind === "전술" && fs.zone === 5 && near) { surface = near.centerlineMaxElev + 45; how = `내부수평표면 = 기본표면 중심선 최고 ${near.centerlineMaxElev}m + 45m = 해발 ${round(surface)}m (${near.name})`; }
  if (surface !== null && ground !== null) {
    const byS = surface - ground;
    const h = floor45 ? Math.max(byS, 45) : byS;
    return { label, aboveGround: round(h), detail: `${how} − 지반고 ${round(ground)}m = 지상 ${round(byS)}m${floor45 && byS < 45 ? " → 지상 45m까지는 허용(법 제10조②)" : ""}`, verified: true };
  }
  if (floor45) return { label, aboveGround: null, detail: `지상 45m까지는 표면높이와 무관하게 허용(법 제10조②) · 45m 초과분은 ${near ? near.name : "해당 기지"} 표면높이와 비교`, verified: false };
  return { label, aboveGround: null, detail: "표면높이 이하로 건축(법 제10조①2) — 기지 활주로 기준 거리·경사로 산정", verified: false };
}

export function airDefenseLimit(amsl: number, ground: number | null): HeightLimit {
  if (ground === null) return { label: "대공방어협조구역", aboveGround: null, detail: `위탁고도 해발 ${amsl}m(지반+건축+옥탑) — 지반고 확인 시 지상 높이 산정`, verified: false };
  return { label: "대공방어협조구역", aboveGround: round(amsl - ground), detail: `위탁고도 해발 ${amsl}m − 지반고 ${round(ground)}m = 지상 ${round(amsl - ground)}m (옥탑 포함) · 초과 시 관할부대 협의`, verified: true };
}

const round = (v: number) => Math.round(v * 10) / 10;
