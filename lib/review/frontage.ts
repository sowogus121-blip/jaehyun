/**
 * 지적 접도 판정: 대지 경계 각 변의 바깥쪽에 어떤 필지(도로·대지 등)가 붙어 있는지와 도로 폭을 지적도형으로 판정한다.
 * '주변 도로명'(반경 검색)과 달리 실제로 대지 경계에 닿은 필지만 본다.
 * 좌표는 경위도(EPSG:4326) 입력 → 대지 중심 기준 평면(m)으로 바꿔 계산.
 */
export type LonLat = [number, number];
export interface CadastralParcel { pnu: string; jibun: string; jimok: string; rings: LonLat[][] }
export interface FrontageEdge {
  length: number;          // m
  azimuth: number;         // 바깥 방향 방위(°, 북=0 시계방향)
  side: string;            // 북·북동·동…
  neighbor: string | null; // 접한 필지 지번(지목)
  isRoad: boolean;
  roadWidth: number | null; // 도로 필지 폭 추정(m) — 경계에서 수직으로 도로 지목 필지를 지나는 거리
  roadName?: string | null;
  neighborPnu?: string | null;
  /** 접한 '도로' 필지가 공공공지·광장·녹지 등 도시계획시설로 결정된 경우 (차량 출입 불가 가능) */
  facility?: string | null;
  /** 접한 도로 필지의 도시계획도로 결정 (예: 중로2류(폭 15m~20m)) */
  planRoad?: string | null;
  /** 지적 폭 추정이 도시계획도로 폭을 크게 넘어 신뢰 낮음 */
  widthUncertain?: boolean;
}
export interface FrontageResult { edges: FrontageEdge[]; roadEdges: FrontageEdge[]; roadLength: number; maxRoadWidth: number | null }

type P = [number, number];
const ROAD_JIMOK = /^(도|도로)$|도로/;
export const isRoadJimok = (j: string) => ROAD_JIMOK.test(j.trim());

function projector(origin: LonLat) {
  const kx = 111_320 * Math.cos(origin[1] * Math.PI / 180), ky = 110_540;
  return (p: LonLat): P => [(p[0] - origin[0]) * kx, (p[1] - origin[1]) * ky];
}
function pip(p: P, ring: P[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > p[1]) !== (yj > p[1]) && p[0] < (xj - xi) * (p[1] - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const SIDES = ["북", "북동", "동", "남동", "남", "남서", "서", "북서"];
const sideOf = (az: number) => SIDES[Math.round(az / 45) % 8];

/** 대지(pnus) 경계 각 변의 접한 필지·도로 폭. 같은 방향으로 이어진 짧은 변은 합친다. */
export function analyzeFrontage(parcels: CadastralParcel[], sitePnus: string[], roadLines: Array<{ name: string; lines: LonLat[][] }> = []): FrontageResult | null {
  const site = parcels.filter((p) => sitePnus.includes(p.pnu));
  if (!site.length) return null;
  const all = site.flatMap((p) => p.rings[0] ?? []);
  const origin: LonLat = [all.reduce((s, p) => s + p[0], 0) / all.length, all.reduce((s, p) => s + p[1], 0) / all.length];
  const to = projector(origin);
  const polys = parcels.map((p) => ({ p, rings: p.rings.map((r) => r.map(to)) }));
  const self = polys.filter((x) => sitePnus.includes(x.p.pnu));
  const others = polys.filter((x) => !sitePnus.includes(x.p.pnu));
  const named = roadLines.map((r) => ({ name: r.name, lines: r.lines.map((l) => l.map(to)) }));
  const segD = (q: P, a: P, b: P) => { const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy; const t = L2 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2)) : 0; return Math.hypot(q[0] - a[0] - t * dx, q[1] - a[1] - t * dy); };
  const nameAt = (q: P, tol: number) => {
    let best: { name: string; d: number } | null = null;
    for (const r of named) for (const l of r.lines) for (let i = 0; i + 1 < l.length; i++) { const d = segD(q, l[i], l[i + 1]); if (d <= tol && (!best || d < best.d)) best = { name: r.name, d }; }
    return best?.name ?? null;
  };
  const inSelf = (q: P) => self.some((s) => s.rings.some((r) => pip(q, r)));
  const hit = (q: P) => others.find((o) => o.rings.some((r) => pip(q, r)))?.p ?? null;
  const raw: FrontageEdge[] = [];
  for (const s of self) {
    const ring = s.rings[0];
    for (let i = 0; i + 1 < ring.length; i++) {
      const a = ring[i], b = ring[i + 1];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
      if (L < 0.5) continue;
      let nx = -dy / L, ny = dx / L;
      const mid: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (inSelf([mid[0] + nx * 0.5, mid[1] + ny * 0.5])) { nx = -nx; ny = -ny; }
      if (inSelf([mid[0] + nx * 0.5, mid[1] + ny * 0.5])) continue; // 합필 내부 경계
      // 변의 25·50·75% 지점에서 1m 바깥 필지 — 다수결
      const votes = [0.25, 0.5, 0.75].map((t) => hit([a[0] + dx * t + nx, a[1] + dy * t + ny]));
      const cnt = (v: CadastralParcel | null) => v ? votes.filter((w) => w?.pnu === v.pnu).length : 0;
      const nb = [votes[1], votes[0], votes[2]].filter(Boolean).sort((x, y) => cnt(y) - cnt(x))[0] ?? null;
      const road = !!nb && isRoadJimok(nb.jimok);
      let width: number | null = null;
      if (road) {
        // 도로 지목 필지를 벗어날 때까지 수직으로 전진 (최대 80m)
        let d = 1;
        for (; d <= 80; d += 0.5) { const q = hit([mid[0] + nx * d, mid[1] + ny * d]); if (!q || !isRoadJimok(q.jimok)) break; }
        width = d <= 80 ? Math.round(d) : null;
      }
      const az = (Math.atan2(nx, ny) * 180 / Math.PI + 360) % 360;
      const roadName = road && named.length ? nameAt([mid[0] + nx * (width ?? 8) / 2, mid[1] + ny * (width ?? 8) / 2], (width ?? 8) / 2 + 8) : null;
      raw.push({ length: L, azimuth: az, side: sideOf(az), neighbor: nb ? `${nb.jibun}${nb.jimok && !nb.jibun.includes(nb.jimok) ? `(${nb.jimok})` : ""}` : null, isRoad: road, roadWidth: width, roadName, neighborPnu: nb?.pnu ?? null });
    }
  }
  // 같은 이웃·방향(±20°)으로 이어지는 변 합치기
  const edges: FrontageEdge[] = [];
  for (const e of raw) {
    const last = edges[edges.length - 1];
    if (last && last.neighbor === e.neighbor && Math.abs(((last.azimuth - e.azimuth + 540) % 360) - 180) < 20) {
      const w = last.length + e.length;
      last.azimuth = (last.azimuth * last.length + e.azimuth * e.length) / w; last.side = sideOf(last.azimuth);
      last.roadWidth = last.roadWidth !== null && e.roadWidth !== null ? Math.max(last.roadWidth, e.roadWidth) : last.roadWidth ?? e.roadWidth;
      last.length = w; last.roadName = last.roadName ?? e.roadName;
    } else edges.push({ ...e });
  }
  for (const e of edges) { e.length = Math.round(e.length * 10) / 10; e.azimuth = Math.round(e.azimuth); }
  const roadEdges = edges.filter((e) => e.isRoad);
  const widths = roadEdges.map((e) => e.roadWidth).filter((w): w is number => w !== null);
  return { edges, roadEdges, roadLength: Math.round(roadEdges.reduce((s, e) => s + e.length, 0) * 10) / 10, maxRoadWidth: widths.length ? Math.max(...widths) : null };
}

/**
 * 접한 도로 필지의 토지이용계획으로 보정:
 *  - 공공공지·광장·녹지·공원·보행자전용도로로 결정된 필지 → 차량 접도 아님 (지목이 '도'여도)
 *  - 도시계획도로 결정 폭보다 지적 폭 추정이 크게 넓으면(교차로·광장 필지) 결정 폭으로 표기
 */
export function annotateRoadEdges(f: FrontageResult, designationsOf: (pnu: string) => Array<{ name: string; conflict: string | null }> | undefined): FrontageResult {
  for (const e of f.roadEdges) {
    const ds = e.neighborPnu ? designationsOf(e.neighborPnu) : undefined;
    if (!ds?.length) continue;
    const inside = ds.filter((d) => d.conflict !== "접함");
    const fac = inside.find((d) => /공공공지|광장|녹지|공원|보행자전용/.test(d.name));
    const road = inside.map((d) => d.name.replace(/\s+/g, "").match(/(광로|대로|중로|소로)\d류(?:\(폭(\d+)m?~(\d+)m?\))?/)).find(Boolean);
    if (road) e.planRoad = road[0];
    if (fac && !road) { e.facility = fac.name; e.isRoad = false; }
    if (road && e.roadWidth !== null && road[3] && e.roadWidth > Number(road[3]) + 5) { e.widthUncertain = true; e.roadWidth = Number(road[3]); }
  }
  f.roadEdges = f.edges.filter((e) => e.isRoad);
  const widths = f.roadEdges.map((e) => e.roadWidth).filter((w): w is number => w !== null);
  f.roadLength = Math.round(f.roadEdges.reduce((s, e) => s + e.length, 0) * 10) / 10;
  f.maxRoadWidth = widths.length ? Math.max(...widths) : null;
  return f;
}

/**
 * 도로 필지가 교차로·여러 노선을 한 필지로 묶은 경우(필지 자체엔 도로 결정이 '접함'만) 지적 폭이 과대 추정된다.
 * 대지가 접한(접함·저촉) 도시계획도로 중 가장 넓은 결정 폭보다 5m 넘게 크면 그 결정 폭으로 상한.
 */
export function capRoadWidthsBySiteRoads(f: FrontageResult, siteDesignations: Array<{ name: string; conflict: string | null }>): FrontageResult {
  const uppers = siteDesignations.map((d) => d.name.replace(/\s+/g, "").match(/(?:광로|대로|중로|소로)\d류\(폭(\d+)m?~(\d+)m?\)/)).filter(Boolean).map((m) => Number(m![2]));
  if (!uppers.length) return f;
  const cap = Math.max(...uppers);
  for (const e of f.roadEdges) {
    if (!e.planRoad && e.roadWidth !== null && e.roadWidth > cap + 5) { e.roadWidth = cap; e.widthUncertain = true; }
  }
  const widths = f.roadEdges.map((e) => e.roadWidth).filter((w): w is number => w !== null);
  f.maxRoadWidth = widths.length ? Math.max(...widths) : null;
  return f;
}

/** 접도 요약 한 줄 */
export function frontageLines(f: FrontageResult): string[] {
  const road = f.roadEdges.map((e) => `${e.side}측 ${e.length}m — ${e.neighbor}${e.roadWidth ? ` 폭 ${e.widthUncertain ? "최대 " : "약 "}${e.roadWidth}m` : ""}${e.planRoad ? ` [${e.planRoad}]` : ""}${e.roadName ? ` (${e.roadName})` : ""}`);
  const fac = f.edges.filter((e) => e.facility).map((e) => `${e.side}측 ${e.length}m — ${e.neighbor} = ${e.facility} 결정 필지 (차량 출입 불가 가능 · 너머 도로는 보행 접근만)`);
  const other = f.edges.filter((e) => !e.isRoad && !e.facility);
  return [
    road.length ? `· 지적 접도: ${road.join(" · ")}` : "· 지적 접도: 도로 지목 필지에 닿는 경계 없음 (맹지 가능 — 통로·사도 확인)",
    ...fac.map((x) => `· ${x}`),
    other.length ? `· 그 외 경계: ${[...new Set(other.map((e) => `${e.side} ${e.neighbor ?? "미확인"}`))].join(" · ")}` : "",
  ].filter(Boolean);
}
