/**
 * 상세 설계개요(개요표) — 사용자 실무 엑셀 양식(설계개요·층별/용도별 면적·타입별 면적·전체사업 면적개요)에
 * 규모검토 결과를 채워 넣을 셀 값을 만든다. 셀 주소는 lib/templates/overview-template 의 양식과 1:1로 맞춘다.
 * 수치는 모두 규모검토 엔진 결과에서 오며, 이 파일은 배치(층별 배분)만 한다.
 */
import type { ScenarioResult } from "../massing/engine";
import type { Project } from "../review/types";
import { USE_SHORT, UNIT_WORD } from "../review/types";
import { describeTiers } from "../review/parking-rules";
import type { ParkingTier } from "../review/types";

export type CellValue = string | number | null;
export interface OverviewSheet { name: string; cells: Record<string, CellValue>; notes: string[] }

const r4 = (v: number) => Math.round(v * 10000) / 10000;

const USE_LABEL = { apartment: "공동주택", urban: "도시형생활주택", officetel: "오피스텔" } as const;

export function buildDetailedOverview(project: Project, r: ScenarioResult, extra: { parkingRule?: string; zones?: string } = {}): OverviewSheet {
  // 양식은 입력칸(AF열·층별 AA/Z열·타입표 L/O/M열)만 채우고, 나머지 면적·주차·지하층·비율은 양식 산식이 계산한다.
  // → 엑셀에서 근생 추가, 주차 1대당 면적, 전용률 등을 바꾸면 전체가 다시 계산된다.
  const s = r.scenario;
  const word = UNIT_WORD[s.use];
  const useLabel = USE_LABEL[s.use];
  const address = project.review?.location?.parcelAddress || project.site.address;
  const cells: Record<string, CellValue> = {};
  const notes: string[] = [];
  const set = (addr: string, v: CellValue) => { cells[addr] = v; };
  const A = r.siteArea;
  const param = (key: string) => project.rows.map((x) => (x.params as Record<string, unknown> | undefined)?.[key]).find((v) => v !== undefined && v !== null);

  // ── 입력 패널 ──
  set("AF5", `${address} 일대 LH 공공임대 규모검토 (${s.name})`);
  set("AF6", address);
  set("AF7", extra.zones ?? (project.review?.landUse ?? []).map((l) => l.name).join(", "));
  set("AF8", r4(A));
  set("AF9", useLabel);
  set("AF10", r.bcrLimit !== null ? r.bcrLimit / 100 : null);
  const mixedTotal = Number(r.farLabel.match(/전체\s*(\d+(?:\.\d+)?)%/)?.[1] ?? NaN);
  const farLimit = Number.isFinite(mixedTotal) ? mixedTotal : r.farApplied;
  set("AF11", farLimit !== null ? farLimit / 100 : null);
  set("AF12", r.farMode === "base" ? "기본용적률" : r.farLabel.replace(/^완화\s*[\d.]+%\s*·\s*/, ""));
  set("AF13", r4(r.plannedBuildingArea));
  const eff = Math.min(95, Math.max(20, s.farEfficiency || s.efficiency)) / 100;
  set("AF14", eff);
  const nonRes = r.nonResidentialArea ?? 0;
  const supplyTotal = r.exclusiveTotal + r.residentialCommon;
  const equipBase = supplyTotal + r.amenityArea + nonRes;
  set("AF15", equipBase ? Math.round((r.equipmentArea / equipBase) * 10000) / 10000 : 0.05);
  set("AF16", r4(r.amenityArea));
  set("AF17", 0.7);
  set("AF18", 0);
  set("AF19", 0);
  // 주거복합 비주거(근생): 1층부터 기준층 면적만큼, 나머지는 2층 — 근생 전용률 70% 가정
  const nrEff = 0.7;
  const nr1 = Math.min(nonRes, r.plannedBuildingArea || nonRes), nr2 = Math.max(0, nonRes - nr1);
  set("AF20", r4(nr1 * nrEff)); set("AF21", r4(nr2 * nrEff)); set("AF22", nrEff);
  const p = r.parking;
  set("AF23", p.special03 !== null ? "Y" : "N");
  set("AF24", r.units && p.legal ? Math.round((p.legal / r.units) * 1000) / 1000 : 0);
  set("AF25", r.nonResidentialSqmPerStall ?? 134);
  set("AF26", 1);
  const totalStalls = (p.applied ?? 0) + (p.nonResidential ?? 0);
  set("AF27", totalStalls ? Math.round((p.mechanical / totalStalls) * 1000) / 1000 : 0);
  set("AF28", project.assumptions.selfParkingArea);
  set("AF29", project.assumptions.mechanicalParkingArea);
  set("AF30", project.assumptions.mechanicalStaging);
  set("AF31", r4(r.basementPlate || A * 0.8));
  set("AF32", r.landscapeArea !== null && A ? Math.round((r.landscapeArea / A) * 10000) / 10000 : 0.15);
  const openRatio = param("publicOpenSpaceRatio") as number | undefined;
  set("AF33", r.openSpaceRequired && openRatio ? r4(A * openRatio / 100) : 0);
  const maxH = param("maxHeight") as number | undefined;
  set("AF34", maxH ? `${maxH}m` : `${r.heightEstimate}m (추정)`);
  const offCap = s.use === "officetel" ? param("officetelMaxFloorArea") as number | undefined : undefined;
  set("AF35", offCap ?? null);

  // ── 타입표 (42~45행) ──
  const types = r.types.filter((t) => t.count > 0);
  if (types.length > 4) notes.push(`타입 ${types.length}개 중 4개까지만 타입표에 입력 — 나머지는 엑셀에서 추가`);
  for (let i = 0; i < 4; i++) {
    const t = types[i];
    set(`L${42 + i}`, t ? t.type.name : null);
    set(`O${42 + i}`, t ? t.exclusive : null);
    set(`M${42 + i}`, t ? t.count : null);
  }
  const units = types.slice(0, 4).reduce((a, t) => a + t.count, 0);

  // ── 층별 세대(실)수: 지상1층은 부대·근생·주차, 2층부터 균등 배분 (양식 행: 10=지상20층 … 29=지상1층) ──
  const floors = Math.max(1, Math.min(r.floorsAbove, 20));
  if (r.floorsAbove > 20) notes.push(`지상 ${r.floorsAbove}층 — 양식은 20층까지라 상부 층 세대를 20층 이하에 몰아 배분`);
  const resFloors = floors >= 2 ? floors - 1 : 1;
  const per = Math.ceil(units / resFloors);
  for (let f = 1; f <= 20; f++) {
    const row = 30 - f;
    const used = f <= floors;
    let u = 0;
    if (used && (floors === 1 || f >= 2)) {
      const idx = floors === 1 ? 0 : f - 2;
      u = Math.max(0, Math.min(per, units - idx * per));
    }
    set(`AA${row}`, u || null);
    set(`Z${row}`, used ? (f === 1 ? project.assumptions.groundFloorHeight : s.floorHeight) : null);
  }

  // 비고
  const remark = [...r.blockers.map((b) => "불가: " + b), ...r.conditions, ...r.missing.map((m) => "근거 필요: " + m), ...notes].slice(0, 12);
  set("C48", remark.length ? remark.map((x) => "· " + x).join("\n") : null);
  void extra.parkingRule; void word;

  // 시트 이름: "공동주택 400%" 처럼 짧게 (엑셀 31자 제한)
  const short = `${USE_SHORT[s.use]} ${r.farMode === "base" ? "기본" : `${r.farApplied ?? ""}%`}${s.parking === "mixed" ? " 기계식" : ""}${s.apply03 ? " 0.3대" : ""}`;
  return { name: short.replace(/[\\/?*[\]:]/g, " ").slice(0, 28), cells, notes };
}

/** 주차 기준 문구 (개요표 주차장 '법규' 칸) */
export function parkingRuleText(project: Project, use: "apartment" | "urban" | "officetel") {
  const key = use === "apartment" ? "parkingApartmentTiers" : use === "urban" ? "parkingUrbanTiers" : "parkingOfficetelTiers";
  const row = project.rows.find((r) => r.params?.[key]);
  const tiers = row?.params?.[key] as ParkingTier[] | undefined;
  return tiers ? describeTiers(tiers, UNIT_WORD[use]) : undefined;
}

export { USE_SHORT };
