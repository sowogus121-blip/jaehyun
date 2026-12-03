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
export interface AirBase { id: string; name: string; lat: number; lon: number; basicEndElev: number | null; centerlineMaxElev: number | null; source: string; sourceUrl: string }

/** 항공정보간행물(AIP) 활주로 표고 — 기본표면 양끝 표고는 활주로 시단 표고 중 낮은 값(보수적) */
export const AIR_BASES: AirBase[] = [
  {
    id: "K-16", name: "서울공항(K-16)", lat: 37.4458, lon: 127.1139,
    basicEndElev: 20.8,        // RWY19 THR 68.1ft · RWY20 THR 68.4ft (북측 끝)
    centerlineMaxElev: 28.4,   // RWY02 THR 93.2ft
    source: "국토교통부 항공정보간행물(AIP) RKSM AD 2.12 (2026-02-18 AIRAC)",
    sourceUrl: "https://aim.koca.go.kr/eaipPub/Package/2026-02-18-AIRAC/html/eAIP/KR-AD-2.RKSM-en-GB.html",
  },
  // 공개 AIP에 활주로 표고가 없는 군 비행장: 가장 가까운 기지 '이름·거리' 표시용 (표면높이 계산에는 쓰지 않음)
  { id: "RKSW", name: "수원비행장(공군 제10전투비행단)", lat: 37.2394, lon: 127.0070, basicEndElev: null, centerlineMaxElev: null, source: "기지 위치(명칭 표시용)", sourceUrl: "" },
  { id: "RKSO", name: "오산비행장(K-55)", lat: 37.0906, lon: 127.0297, basicEndElev: null, centerlineMaxElev: null, source: "기지 위치(명칭 표시용)", sourceUrl: "" },
  {
    id: "RKTU", name: "청주공항(공군 제17전투비행단)", lat: 36.7164, lon: 127.4992,
    basicEndElev: 50.6, centerlineMaxElev: 58.4, // RWY06L THR 50.6m · RWY24L THR 58.357m
    source: "국토교통부 항공정보간행물(AIP) RKTU AD 2.12 (2025-07-24)",
    sourceUrl: "https://aim.koca.go.kr/eaipPub/Package/2025-07-24/html/eAIP/KR-AD-2.RKTU-en-GB.html",
  },
  {
    id: "RKJJ", name: "광주공항(공군 제1전투비행단)", lat: 35.1264, lon: 126.8089,
    basicEndElev: 13.2, centerlineMaxElev: 14.7, // RWY04R THR 13.22m · RWY22R THR 14.69m
    source: "국토교통부 항공정보간행물(AIP) RKJJ AD 2.12 (2023-07-27)",
    sourceUrl: "https://aim.koca.go.kr/eaipPub/Package/2023-07-27/html/eAIP/KR-AD-2.RKJJ-en-GB.html",
  },
  {
    id: "RKTN", name: "대구공항(공군 제11전투비행단, K-2)", lat: 35.8942, lon: 128.6589,
    basicEndElev: 33.4, centerlineMaxElev: 36.6, // RWY13R THR 33.4m · RWY31R THR 36.6m
    source: "국토교통부 항공정보간행물(AIP) RKTN AD 2.12 (2016-11-24)",
    sourceUrl: "https://aim.koca.go.kr/eaipPub/Package/2016-11-24/html/eAIP/KR-AD-2.RKTN-ko-KR.html",
  },
  {
    id: "RKNW", name: "원주공항(공군 제8전투비행단)", lat: 37.4381, lon: 127.9603,
    basicEndElev: 99.0, centerlineMaxElev: 100.7, // RWY03 THR 99m · RWY21 THR 100.7m
    source: "국토교통부 항공정보간행물(AIP) RKNW AD 2.12 (2023-06-29)",
    sourceUrl: "https://aim.koca.go.kr/eaipPub/Package/2023-06-29/html/eAIP/KR-AD-2.RKNW-en-GB.html",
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
  const m = (text ?? "").replace(/\s+/g, "").match(/대공방어협조구역\(?(?:[^)]*?위탁고도[:：]?)?해발(\d+(?:\.\d+)?)m/);
  return m ? Number(m[1]) : null;
}

/** "비행안전제3구역(전술)" → { zone: 3, kind: "전술" } */
export function parseFlightSafety(text: string | null | undefined): { zone: number; kind: "전술" | "지원" | "헬기" } | null {
  const m = (text ?? "").replace(/\s+/g, "").match(/비행안전제(\d)구역\((전술|지원|헬기)/);
  return m ? { zone: Number(m[1]), kind: m[2] as "전술" | "지원" | "헬기" } : null;
}

export function nearestAirBase(site: { lat: number; lon: number }): AirBase | null {
  const b = AIR_BASES.map((x) => ({ x, d: distanceM(site, x) })).sort((p, q) => p.d - q.d)[0];
  return b && b.d < 25000 ? b.x : null;
}

export interface HeightLimit { label: string; aboveGround: number | null; detail: string; verified: boolean; /** 표면높이와 무관하게 지어도 되는 지상 높이(법 제10조②) */ freeUpTo?: number; base?: string }

export function flightSafetyLimit(fs: { zone: number; kind: string }, site: { lat: number; lon: number } | null, ground: number | null): HeightLimit {
  const floor45 = (fs.kind === "전술" && [3, 5, 6].includes(fs.zone)) || (fs.kind === "지원" && [4, 5].includes(fs.zone));
  const label = `비행안전 제${fs.zone}구역(${fs.kind})`;
  const near = site ? nearestAirBase(site) : null;
  let surface: number | null = null, how = "";
  const dist = near && site ? ` 약 ${(distanceM(site, near) / 1000).toFixed(1)}km` : "";
  if (fs.kind === "전술" && fs.zone === 3 && near && near.basicEndElev !== null) { surface = near.basicEndElev + 152; how = `접근수평표면 = 기본표면 끝 표고 ${near.basicEndElev}m + 152m = 해발 ${round(surface)}m (${near.name})`; }
  if (fs.kind === "전술" && fs.zone === 5 && near && near.centerlineMaxElev !== null) { surface = near.centerlineMaxElev + 45; how = `내부수평표면 = 기본표면 중심선 최고 ${near.centerlineMaxElev}m + 45m = 해발 ${round(surface)}m (${near.name})`; }
  if (surface !== null && ground !== null) {
    const byS = surface - ground;
    const h = floor45 ? Math.max(byS, 45) : byS;
    return { label, aboveGround: round(h), detail: `${how} − 지반고 ${round(ground)}m = 지상 ${round(byS)}m${floor45 && byS < 45 ? " → 지상 45m까지는 허용(법 제10조②)" : ""}`, verified: true, base: near ? `${near.name}${dist}` : undefined };
  }
  if (floor45) return { label, aboveGround: null, freeUpTo: 45, base: near ? `${near.name}${dist}` : undefined, detail: `45m 넘으면 ${near ? near.name : "해당 기지"} 표면높이 계산·관할부대 협의`, verified: true };
  return { label, aboveGround: null, detail: "표면높이 이하로 건축(법 제10조①2) — 기지 활주로 기준 거리·경사로 산정", verified: false };
}

export function airDefenseLimit(amsl: number, ground: number | null): HeightLimit {
  if (ground === null) return { label: "대공방어협조구역", aboveGround: null, detail: `위탁고도 해발 ${amsl}m(지반+건축+옥탑) — 지반고 확인 시 지상 높이 산정`, verified: false };
  return { label: "대공방어협조구역", aboveGround: round(amsl - ground), detail: `위탁고도 해발 ${amsl}m − 지반고 ${round(ground)}m = 지상 ${round(amsl - ground)}m (옥탑 포함) · 초과 시 관할부대 협의`, verified: true };
}

const round = (v: number) => Math.round(v * 10) / 10;

// ───────── 서울 가로구역별 건축물 높이 (건축법 제60조, 서울시 고시 제2024-300호) ─────────
/** 지정구역(47개 가로) — 지침도 블록별 간선·이면 높이 */
export const SEOUL_DESIGNATED_STREETS = [
  "테헤란로", "경인로", "시흥대로", "동일로", "황학동", "천호대로", "공항로", "대방로", "동이로", "장한로", "강남대로", "노량진로", "구의로", "아차산로", "연서로",
  "남부터미널", "남부순환로", "도봉로", "광나루로", "광나루길", "통일로", "만리재길", "만리재로", "망우로", "은평로", "도산대로", "미아로", "동소문로", "가마산로", "가마산길", "가좌로",
  "동작대로", "보문로", "백제고분로", "연희로", "봉은사로", "원효로", "둔촌로", "양재대로", "서교로", "월드컵북로", "서초로", "이문로", "상도로", "상도동길", "대흥로", "독막로",
  "언주로", "화랑로", "영동대로", "왕산로", "하정로", "화곡로",
];
export const SEOUL_STREET_SOURCE = { title: "서울특별시 고시 제2024-300호 가로구역별 건축물 높이계획 운영지침(산정구역·지정구역)", url: "https://archiculture.seoul.go.kr/web/noti/ptce/ptceDetail.do?post_no=1B4B8293C3C40130E063C0A8A0234CEC", effectiveDate: "2024-06-20" };

/** 산정구역 높이계수 α: 4m 이하 2.0 · 4~12m 2.0−(W−4)/10 · 12m 초과 1.5 */
export function streetAlpha(w: number) { return w <= 4 ? 2.0 : w <= 12 ? 2.0 - (w - 4) / 10 : 1.5; }

export function seoulStreetHeight(opts: { zone: string; roads: Array<{ name: string; minWidth: number | null }>; bbox: [number, number, number, number] | null | undefined }): HeightLimit | null {
  if (!/일반상업|준주거|준공업/.test(opts.zone)) return null;
  const named = opts.roads.map((r) => r.name.replace(/\s+/g, ""));
  const designated = SEOUL_DESIGNATED_STREETS.find((s) => named.some((n) => n.startsWith(s) && !/\d+길/.test(n.slice(s.length))));
  if (designated) return { label: `가로구역 지정구역(${designated})`, aboveGround: null, detail: `${designated} 높이지정구역이면 지침도 블록별 '간선'(간선가로 접한 길이의 3배 이내)·'이면' 높이 적용 — 블록 높이표 대조`, verified: false };
  const widths = opts.roads.map((r) => r.minWidth).filter((v): v is number => typeof v === "number" && v > 0);
  if (!widths.length || !opts.bbox) return { label: "가로구역 산정구역", aboveGround: null, detail: "기준높이 H=(W+L/2)×α — 전면도로 폭(W) 미확인", verified: false };
  const W = Math.max(...widths);
  const [x0, y0, x1, y1] = opts.bbox;
  const lat = (y0 + y1) / 2;
  const dx = (x1 - x0) * 111_320 * Math.cos((lat * Math.PI) / 180), dy = (y1 - y0) * 111_320;
  const L = Math.min(dx, dy);
  const a = streetAlpha(W);
  const H = (W + L / 2) * a;
  return {
    label: "가로구역 산정구역 기준높이", aboveGround: Math.round(H * 10) / 10,
    detail: `H=(W ${W}m + L ${Math.round(L * 10) / 10}m/2)×α ${Math.round(a * 100) / 100} = ${Math.round(H * 10) / 10}m (W=접한 도시계획도로 최소폭, L=대상 필지 깊이로 추정 — 원래 L은 좌우 2필지 포함 5필지 평균 종심) · 공개공지·공공보행통로 등으로 최대 1.2배(${Math.round(H * 12) / 10}m)`,
    verified: false,
  };
}
