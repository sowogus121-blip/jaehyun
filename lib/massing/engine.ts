/**
 * 개략 건축규모 산정 엔진.
 * 법규 수치는 resolveParams()가 돌려준 값(원문 확인·검토자 입력 행)만 사용하고,
 * 배치·면적 효율 같은 설계 가정은 Assumptions / Scenario에서 받는다.
 * 모든 결과는 설계도서 이전의 개략 검토값이다.
 */
import { tierRatio, describeTiers } from "../review/parking-rules";
import type { ResolvedParams } from "../review/params";
import type { Assumptions, BusinessType, FarOption, ParkingTier, Scenario, SiteInput, UnitType, UseKind, UseVerdict } from "../review/types";
import { USE_SHORT, UNIT_WORD } from "../review/types";

export type Feasibility = "ok" | "conditional" | "review" | "hold" | "blocked" | "insufficient";

export interface TypeResult {
  type: UnitType;
  count: number;
  exclusive: number;      // 1세대(호) 전용
  supplyArea: number;     // 공동주택: 공급면적 / 오피스텔: 지상 용적률 산정면적
  contractArea: number;   // 계약면적
}

export interface ParkingBreakdown {
  ratio: number | null;
  legal: number | null;
  special03: number | null;
  applied: number | null;
  self: number;
  mechanical: number;
  accessible: number;
  area: number;
  mechanicalCap: number | null;
  /** 주거복합 비주거 부분 부설주차 (자주식) */
  nonResidential: number;
}

export interface Check { label: string; limit: string; planned: string; ok: boolean | null }

export interface ScenarioResult {
  scenario: Scenario;
  feasibility: Feasibility;
  blockers: string[];
  conditions: string[];
  missing: string[];
  warnings: string[];
  formulas: string[];
  checks: Check[];
  siteArea: number;
  bcrLimit: number | null;
  farApplied: number | null;
  farMode: "base" | "relaxed" | "custom";
  /** 적용 용적률 설명 (예: 완화 400% · 공공임대 추가공급) */
  farLabel: string;
  maxBuildingArea: number;
  legalMaxFloorArea: number;      // 법규상 최대 용적률 산정 연면적
  plannedBuildingArea: number;    // 계획 건축면적 (기준층)
  units: number;
  unitsByFar: number;
  unitsByEnvelope: number | null;
  types: TypeResult[];
  exclusiveTotal: number;
  residentialCommon: number;
  amenityArea: number;
  aboveGroundArea: number;        // 계획 가능 연면적 = 용적률 산정 연면적 (지상)
  floorsAbove: number;
  legalFloors: number | null;
  heightEstimate: number;
  parking: ParkingBreakdown;
  equipmentArea: number;
  basementNeeded: number;
  basementPlate: number;
  floorsBelow: number;
  basementArea: number;
  totalFloorArea: number;
  plannedBcr: number;
  plannedFar: number;
  landscapeArea: number | null;
  exclusiveRatio: number;         // 전용률 (공동주택: 전용/공급, 오피스텔: 전용/계약)
  openSpaceRequired: boolean | null;
  /** 주거복합 비주거(근생 등) 연면적 */
  nonResidentialArea?: number;
  /** 적용된 비주거 주차 기준 (시설면적 ㎡당 1대) */
  nonResidentialSqmPerStall?: number;
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const fmt = (v: number, d = 1) => v.toLocaleString("ko-KR", { maximumFractionDigits: d });
const ceil = (v: number) => Math.ceil(Math.max(0, v) - 1e-9);

const VERDICT_KEY: Record<UseKind, { use: "useApartment" | "useUrban" | "useOfficetel"; mech: "mechApartment" | "mechUrban" | "mechOfficetel"; lh: "lhMechApartment" | "lhMechUrban" | "lhMechOfficetel"; parking: "parkingApartment" | "parkingUrban" | "parkingOfficetel"; tiers: "parkingApartmentTiers" | "parkingUrbanTiers" | "parkingOfficetelTiers" }> = {
  apartment: { use: "useApartment", mech: "mechApartment", lh: "lhMechApartment", parking: "parkingApartment", tiers: "parkingApartmentTiers" },
  urban: { use: "useUrban", mech: "mechUrban", lh: "lhMechUrban", parking: "parkingUrban", tiers: "parkingUrbanTiers" },
  officetel: { use: "useOfficetel", mech: "mechOfficetel", lh: "lhMechOfficetel", parking: "parkingOfficetel", tiers: "parkingOfficetelTiers" },
};

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  floorPlateRatio: 85,
  basementRatio: 80,
  selfParkingArea: 33,
  mechanicalParkingArea: 16,
  mechanicalStaging: 60,
  equipmentRatio: 2.5,
  equipmentMin: 60,
  groundFloorHeight: 4.5,
  amenityApartment: 1.2,
  amenityOfficetel: 0.8,
  otherCommonRatio: 100,
};

export function defaultScenario(use: UseKind, id: string, overrides: Partial<Scenario> = {}): Scenario {
  const base: Record<UseKind, Pick<Scenario, "types" | "efficiency" | "farEfficiency" | "floorHeight">> = {
    apartment: { types: [{ id: "t1", name: "46A", exclusive: 46, share: 100, supply: "newlywed" }], efficiency: 75, farEfficiency: 75, floorHeight: 2.9 },
    urban: { types: [{ id: "t1", name: "26A", exclusive: 26, share: 100, supply: "youth" }], efficiency: 72, farEfficiency: 72, floorHeight: 2.9 },
    officetel: { types: [{ id: "t1", name: "25A", exclusive: 25, share: 100, supply: "youth" }], efficiency: 45, farEfficiency: 70, floorHeight: 3.1 },
  };
  return {
    id, name: USE_SHORT[use], use, farMode: "base", parking: "self", mechanicalShare: 0, apply03: false,
    unitsPerFloor: 0, ...base[use], ...overrides,
  };
}

function distribute(total: number, types: UnitType[]): number[] {
  const shares = types.map((t) => Math.max(0, t.share));
  const sum = shares.reduce((a, b) => a + b, 0) || 1;
  const raw = shares.map((s) => (total * s) / sum);
  const counts = raw.map(Math.floor);
  let rest = total - counts.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => [v - Math.floor(v), i] as const).sort((a, b) => b[0] - a[0]);
  for (const [, i] of order) { if (rest <= 0) break; counts[i] += 1; rest -= 1; }
  return counts;
}

export interface MassingInput {
  params: ResolvedParams;
  /** 법규검토표에서 아직 후보인 수치 (완화 용적률 참고 계산용) */
  candidates?: ResolvedParams;
  scenario: Scenario;
  assumptions: Assumptions;
  site: Pick<SiteInput, "business" | "supplies" | "transitWithin500m">;
}

export function runScenario({ params, candidates, scenario, assumptions: a, site }: MassingInput): ScenarioResult {
  const blockers: string[] = [], conditions: string[] = [], missing: string[] = [], warnings: string[] = [], formulas: string[] = [];
  const keys = VERDICT_KEY[scenario.use];
  const word = UNIT_WORD[scenario.use];
  const lh = site.business === "lh-purchase";
  const A = Number(params.siteArea?.value ?? 0);
  // 확정값이 없으면 법규검토표 후보값(조례 원문 자동추출 등)으로 '검토요망' 계산
  const bcrConfirmed = params.bcr?.value as number | undefined;
  const farConfirmed = params.far?.value as number | undefined;
  const bcr = bcrConfirmed ?? (candidates?.bcr?.value as number | undefined);
  const baseFar = farConfirmed ?? (candidates?.far?.value as number | undefined);
  if ((bcrConfirmed === undefined && bcr !== undefined) || (farConfirmed === undefined && baseFar !== undefined))
    conditions.push(`검토요망: 건폐율·용적률 — 법규검토표 후보값(${bcr ?? "?"}% / ${baseFar ?? "?"}%)으로 우선 반영 · ${candidates?.far?.note ?? candidates?.bcr?.note ?? "지구단위계획·조례 확인"}`.slice(0, 200));
  const relaxed = params.relaxedFar?.value as number | undefined;
  if (!A) missing.push("대지면적");
  if (bcr === undefined) missing.push("건폐율 (원문 확인 또는 검토자 입력)");
  if (baseFar === undefined) missing.push("기본 용적률 (원문 확인 또는 검토자 입력)");
  let farApplied: number | undefined = baseFar;
  let farLabel = baseFar !== undefined ? `기본 ${baseFar}%` : "기본";
  if (scenario.farMode === "relaxed") {
    // 확정(원문 확인·검토자 입력) 값이 없으면 후보값으로 '참고 계산'하고 조건으로 표시한다.
    const confirmedOptions = (params.relaxedFarOptions?.value as FarOption[] | undefined) ?? [];
    const candidateOptions = (candidates?.relaxedFarOptions?.value as FarOption[] | undefined) ?? [];
    const options = confirmedOptions.length ? confirmedOptions : candidateOptions;
    const confirmedFar = relaxed ?? confirmedOptions.find((o) => o.far === scenario.relaxedFar)?.far;
    const pickedOption = options.find((o) => o.far === scenario.relaxedFar) ?? options.find((o) => o.far === (relaxed ?? candidates?.relaxedFar?.value)) ?? options[0];
    const value = scenario.relaxedFar ?? relaxed ?? (candidates?.relaxedFar?.value as number | undefined) ?? pickedOption?.far;
    if (value === undefined && scenario.use !== "officetel" && params.residentialFarCapRelaxed?.value !== undefined) {
      // 주거복합 임대 확보 완화: 전체 용적률은 기본값 그대로, 주거용 부분 상한만 올라간다 (아래 주거복합 처리)
      farApplied = baseFar;
    } else if (value === undefined) missing.push("완화 용적률 (완화 요건 확인 후 법규검토표에서 확정)");
    else {
      farApplied = value;
      const opt = options.find((o) => o.far === value);
      farLabel = `완화 ${value}%${opt ? ` · ${opt.label}` : ""}`;
      if (opt?.condition) conditions.push(`완화 ${value}% 요건: ${opt.condition}`);
      const isConfirmed = confirmedFar === value || confirmedOptions.some((o) => o.far === value);
      if (!isConfirmed) conditions.push(`완화 ${value}%는 법규검토표에서 아직 후보 (요건 확인 전 참고 계산)`);
    }
  } else if (scenario.farMode === "custom") {
    if (!scenario.customFar) missing.push("검토자 지정 용적률");
    else {
      farApplied = scenario.customFar;
      farLabel = `지정 ${scenario.customFar}%`;
      conditions.push(`검토자 지정 용적률 ${scenario.customFar}% (근거는 법규검토표 비고에 기록 필요)`);
    }
  }

  // 상업지역 주거복합(공동주택+주거 외 용도): 주거용 부분 용적률 상한과 비주거 최소비율 (예: 서울 별표 16)
  const resCap = params.residentialFarCap?.value as number | undefined;
  const resCapRelaxed = params.residentialFarCapRelaxed?.value as number | undefined;
  const nonResPct = (params.nonResidentialMinRatio?.value as number | undefined) ?? 0;
  let mixedNote: { resFar: number; totalFar: number; nonResPct: number } | null = null;
  if (scenario.use !== "officetel" && resCap !== undefined && farApplied !== undefined) {
    const useRelaxedCap = scenario.farMode === "relaxed" && resCapRelaxed !== undefined;
    const cap = useRelaxedCap ? resCapRelaxed! : resCap;
    const totalCap = scenario.farMode === "relaxed" && !useRelaxedCap ? farApplied : (baseFar ?? farApplied);
    const resFar = Math.min(cap, farApplied, totalCap * (1 - nonResPct / 100));
    const totalFar = Math.min(totalCap, nonResPct < 100 ? resFar / (1 - nonResPct / 100) : resFar);
    mixedNote = { resFar, totalFar: Math.round(totalFar * 10) / 10, nonResPct };
    farApplied = resFar;
    farLabel = `주거복합 · 주거 ${resFar}%${useRelaxedCap ? " (임대 확보 완화)" : ""} + 비주거 ${nonResPct}% 이상 = 전체 ${mixedNote.totalFar}%`;
    conditions.push(`주거복합으로만 가능: 주거 외 용도(근린·판매·업무 등, 오피스텔 제외)를 연면적의 ${nonResPct}% 이상 배치`);
    if (useRelaxedCap) conditions.push(`주거용 ${resCapRelaxed}%는 임대주택 추가 확보 시: 증가 용적률(${resCap}%→${resCapRelaxed}%)의 1/2을 임대주택으로`);
  }

  // 상위계획(지구단위계획·재정비촉진계획 등) 결정내용이 반영되지 않았으면 아래 수치는 조례 기준 참고값 → '보류'
  const planOverride = params.planOverride?.value as string | undefined;
  if (planOverride) conditions.unshift(`보류: ${planOverride} 결정내용 미반영 — 아래 수치는 조례 일반기준 참고값 (계획이 용도·용적률·높이를 다르게 정할 수 있음)`);

  const useVerdict = params[keys.use]?.value as UseVerdict | undefined;
  if (useVerdict === "prohibited") blockers.push(`${USE_SHORT[scenario.use]}: 법규상 허용되지 않는 용도 (규모검토 대상 제외)`);
  else if (useVerdict === "conditional") conditions.push(`${USE_SHORT[scenario.use]} 허용 조건부 (법규검토표 비고 확인)`);
  else if (!useVerdict) conditions.push(`${USE_SHORT[scenario.use]} 허용 여부 근거 미확정`);

  const types = scenario.types.filter((t) => t.exclusive > 0 && t.share > 0);
  if (!types.length) missing.push("타입 구성 (전용면적·구성비)");
  const shareSum = types.reduce((s, t) => s + t.share, 0) || 1;
  const avgExclusive = types.reduce((s, t) => s + t.exclusive * t.share, 0) / shareSum;
  const farEff = Math.min(95, Math.max(20, scenario.farEfficiency || scenario.efficiency)) / 100;
  const contractEff = Math.min(95, Math.max(20, scenario.efficiency)) / 100;
  const grossPerUnit = avgExclusive > 0 ? avgExclusive / farEff : 0;

  // 높이·층수 제한
  const maxFloors = params.maxFloors?.value as number | undefined;
  const maxHeight = params.maxHeight?.value as number | undefined;
  const floorsByHeight = maxHeight && maxHeight >= a.groundFloorHeight
    ? Math.floor((maxHeight - a.groundFloorHeight) / scenario.floorHeight) + 1 : undefined;
  const legalFloors = [maxFloors, floorsByHeight].filter((v): v is number => typeof v === "number" && v > 0);
  const floorLimit = legalFloors.length ? Math.min(...legalFloors) : null;
  if (floorLimit === null) warnings.push("최고높이·층수 제한 미확정: 용적률·건폐율 기준으로만 산정 (일조·인동거리 검토 후 층수 조정 필요)");

  const empty = (): ScenarioResult => ({
    scenario, feasibility: blockers.length ? "blocked" : "insufficient", blockers, conditions, missing, warnings, formulas, checks: [],
    siteArea: A, bcrLimit: bcr ?? null, farApplied: farApplied ?? null, farMode: scenario.farMode, farLabel,
    maxBuildingArea: 0, legalMaxFloorArea: 0, plannedBuildingArea: 0, units: 0, unitsByFar: 0, unitsByEnvelope: null,
    types: types.map((type) => ({ type, count: 0, exclusive: type.exclusive, supplyArea: 0, contractArea: 0 })),
    exclusiveTotal: 0, residentialCommon: 0, amenityArea: 0, aboveGroundArea: 0, floorsAbove: 0, legalFloors: floorLimit, heightEstimate: 0,
    parking: { ratio: null, legal: null, special03: null, applied: null, self: 0, mechanical: 0, accessible: 0, area: 0, mechanicalCap: null, nonResidential: 0 },
    equipmentArea: 0, basementNeeded: 0, basementPlate: 0, floorsBelow: 0, basementArea: 0, totalFloorArea: 0,
    plannedBcr: 0, plannedFar: 0, landscapeArea: null, exclusiveRatio: 0, openSpaceRequired: null,
  });
  if (blockers.length || missing.length) return empty();

  const bcrV = bcr as number, farV = farApplied as number;
  const setbackLoss = params.setbackLoss?.value as number | undefined;
  const buildableCap = setbackLoss && setbackLoss > 0 ? A - setbackLoss : undefined;
  const maxBuildingArea = Math.min(A * bcrV / 100, buildableCap && buildableCap > 0 ? buildableCap : Infinity);
  if (buildableCap && buildableCap < A * bcrV / 100) conditions.push(`건축면적: 건축한계선 안쪽 ${fmt(buildableCap)}㎡로 제한 (건폐율 한도 ${fmt(A * bcrV / 100)}㎡보다 작음)`);
  const legalMaxFloorArea = A * farV / 100;
  let plannedBuildingArea = maxBuildingArea * a.floorPlateRatio / 100;
  if (scenario.unitsPerFloor > 0) {
    const byUnits = scenario.unitsPerFloor * grossPerUnit;
    if (byUnits > maxBuildingArea) warnings.push(`기준층 ${scenario.unitsPerFloor}${word} 조합(${fmt(byUnits)}㎡)이 최대 건축면적 ${fmt(maxBuildingArea)}㎡를 초과하여 건폐율 한도로 축소`);
    plannedBuildingArea = Math.min(byUnits, maxBuildingArea);
  }

  // LH 커뮤니티 기준 (확정 수치가 있을 때만)
  const commThreshold = params.lhCommunityThreshold?.value as number | undefined;
  const commSqm = params.lhCommunitySqmPerHome?.value as number | undefined;
  const amenityPer = scenario.use === "officetel" ? a.amenityOfficetel : a.amenityApartment;
  const amenityFor = (u: number) => {
    const base = u * amenityPer;
    const lhMin = lh && commThreshold && commSqm && u >= commThreshold ? u * commSqm : 0;
    return Math.max(base, lhMin);
  };
  const solve = (limit: number) => {
    if (grossPerUnit <= 0 || !Number.isFinite(limit)) return 0;
    let u = Math.floor(limit / grossPerUnit);
    for (let i = 0; i < 20; i++) {
      const next = Math.max(0, Math.floor((limit - amenityFor(u)) / grossPerUnit));
      if (next === u) break;
      u = next;
    }
    while (u > 0 && u * grossPerUnit + amenityFor(u) > limit + 1e-6) u -= 1;
    return u;
  };
  const envelope = floorLimit !== null ? plannedBuildingArea * floorLimit : Infinity;
  // 조례(용도지역 건축제한 별표): 업무시설(오피스텔) 바닥면적 합계 한도 — 예) 서울 3종일반주거 3,000㎡ 미만
  const offCap = scenario.use === "officetel" ? params.officetelMaxFloorArea?.value as number | undefined : undefined;
  const offLimit = offCap ? offCap - 0.01 : Infinity;
  const unitsByFar = solve(Math.min(legalMaxFloorArea, offLimit));
  const unitsByEnvelope = floorLimit !== null ? solve(envelope) : null;
  const units = Math.min(unitsByFar, unitsByEnvelope ?? Infinity);
  if (unitsByEnvelope !== null && unitsByEnvelope < unitsByFar) warnings.push(`층수 제한(${floorLimit}층)으로 용적률 한도보다 ${unitsByFar - unitsByEnvelope}${word} 적게 계획됨`);

  const counts = distribute(units, types);
  const amenityArea = units > 0 ? amenityFor(units) : 0;
  const exclusiveTotal = types.reduce((s, t, i) => s + t.exclusive * counts[i], 0);
  const residentialGross = types.reduce((s, t, i) => s + (t.exclusive / farEff) * counts[i], 0);
  const residentialCommon = residentialGross - exclusiveTotal;
  // 주거복합: 비주거 연면적(최소비율) 포함
  const nonResArea = mixedNote && mixedNote.nonResPct > 0 ? (residentialGross + amenityArea) * mixedNote.nonResPct / (100 - mixedNote.nonResPct) : 0;
  const nonResSqm = params.parkingNonResSqm?.value as number | undefined;
  const nonResStalls = nonResArea > 0 && nonResSqm ? ceil(nonResArea / nonResSqm) : 0;
  if (mixedNote && nonResArea > 0) formulas.push(`주거복합 비주거 연면적 ≥ ${fmt(nonResArea)}㎡ (주거 ${fmt(residentialGross + amenityArea)}㎡ × ${mixedNote.nonResPct}/${100 - mixedNote.nonResPct})` + (nonResSqm ? ` · 비주거(근린생활시설) 부설주차 = ${fmt(nonResArea)}㎡ ÷ ${nonResSqm}㎡ = ${nonResStalls}대` : " · 비주거 부설주차 기준 미확정"));
  if (mixedNote && nonResArea > 0 && !nonResSqm) conditions.push("주거복합 비주거 부설주차 기준(시설면적 ㎡당 1대) 미확정 — 주차·지하층에 미반영");
  const aboveGroundArea = residentialGross + amenityArea + nonResArea;
  const floorsAbove = plannedBuildingArea > 0 ? ceil(aboveGroundArea / plannedBuildingArea) : 0;
  const heightEstimate = floorsAbove > 0 ? a.groundFloorHeight + (floorsAbove - 1) * scenario.floorHeight : 0;

  // 주차
  const ratio = params[keys.parking]?.value as number | undefined;
  const tiers = params[keys.tiers]?.value as ParkingTier[] | undefined;
  if (ratio === undefined && !tiers?.length) conditions.push(`${USE_SHORT[scenario.use]} 법정 주차기준(대/${word}) 미확정: 주차·지하층 산정 보류`);
  // 조례 별표의 세대(호)당 최소대수 구간: 타입별 전용면적으로 대수를 합산
  const byTiers = tiers?.length ? ceil(types.reduce((s, t, i) => s + counts[i] * tierRatio(tiers, t.exclusive), 0)) : null;
  const byRatio = ratio !== undefined ? ceil(units * ratio) : null;
  const legal = byTiers !== null || byRatio !== null ? Math.max(byTiers ?? 0, byRatio ?? 0) : null;
  if (byTiers !== null && byRatio === null) conditions.push(`법정주차 = 조례 별표 ${word}당 최소대수(${describeTiers(tiers!, word as "세대" | "호")}) 적용 · 「주택건설기준」 제27조 전용면적 합계 기준 산정치가 더 크면 그 값`);
  let special03: number | null = null;
  if (scenario.apply03) {
    const v03 = params.lhParking03?.value as UseVerdict | undefined;
    const maxArea = (params.lhParking03MaxArea?.value as number | undefined) ?? 30;
    const reasons: string[] = [];
    if (!lh) reasons.push("LH 매입약정 사업 아님");
    if (!v03 || v03 === "prohibited") reasons.push("0.3대 특례 적용 근거가 법규검토표에서 확인되지 않음");
    if (types.some((t) => t.exclusive >= maxArea)) reasons.push(`전용 ${maxArea}㎡ 이상 타입 포함`);
    if (scenario.use === "urban" && params.urbanParkingUseCondition?.value) reasons.push("지구단위계획상 도시형생활주택(소형주택)은 세대당 강화 주차대수를 확보해야 허용용도 — 0.3대로 줄이면 불허용도");
    const trv = params.transitReview?.value as "within" | "review" | "outside" | undefined;
    // 입지 조건은 청년형에만: 대안의 타입별 공급유형 기준 (고령자형은 입지 무관)
    const typeSupplies = types.map((t) => t.supply).filter(Boolean);
    const youthPlanned = typeSupplies.length ? typeSupplies.includes("youth") : site.supplies.includes("youth");
    if (typeSupplies.length && typeSupplies.some((s) => s !== "youth" && s !== "senior")) reasons.push("0.3대 특례는 청년·고령자형만 — 다른 공급유형 타입 포함");
    if (youthPlanned && !site.transitWithin500m && trv !== "within") {
      // 공고는 직선 500m 이내 — 500m를 넘으면(경계 50m 포함) 적용하지 않고, 더 가까운 출구·교문이 확인되면 입지를 직접 체크
      reasons.push(trv === "review" ? "청년형: 역 출구·대학 교문 500m 초과(경계 거리) — 더 가까운 출구 확인 전 미적용 (고령자형은 입지 무관)" : "청년형: 역 출구·대학 500m 입지 미확인");
    }
    if (reasons.length) conditions.push("0.3대 특례 미적용: " + reasons.join(", "));
    else {
      special03 = ceil(units * 0.3);
      if (v03 === "conditional") conditions.push("0.3대 특례: LH 선정심의·매입약정·허가권자 협의 조건부");
    }
  }
  const applied = special03 ?? legal;
  const accessible = applied ? Math.max(1, ceil(applied * 0.03)) : 0;
  let mechanical = 0;
  let mechanicalCap: number | null = null;
  if (scenario.parking === "mixed" && applied) {
    const ord = params[keys.mech]?.value as UseVerdict | undefined;
    const lhv = params[keys.lh]?.value as UseVerdict | undefined;
    if (ord === "prohibited") blockers.push("조례상 해당 용도 기계식주차 설치 불가");
    else if (!ord) conditions.push("검토요망: 조례상 기계식 제한 조항 미확인 — 제한 없는 것으로 보고 우선 반영 (조례·주차장법 시행규칙 기계식 설치기준 확인)");
    if (lh && lhv === "prohibited") {
      const okUses = ([["urban", "도시형생활주택"], ["officetel", "주거용 오피스텔"], ["apartment", "공동주택"]] as const)
        .filter(([u]) => params[VERDICT_KEY[u].lh]?.value && params[VERDICT_KEY[u].lh]?.value !== "prohibited").map(([, n]) => n);
      blockers.push(`LH 기계식주차 불가: LH 공고상 기계식은 ${okUses.length ? okUses.join("·") : "허용 요건 충족 주택유형"}만 허용 — ${USE_SHORT[scenario.use]}는 전부 자주식으로 계획 (기계식이 필요하면 ${okUses.join("·") || "다른 주택유형"}으로 변경)`);
    }
    else if (lh && !lhv) conditions.push("LH 기계식 인수기준 미확정");
    const mechTransitOut = lh && lhv !== "prohibited" && params.lhMechNeedsTransit?.value === 1 && params.transitReview?.value === "review" && !site.transitWithin500m;
    if (mechTransitOut) conditions.push("LH 기계식 미적용: 역세권 500m 초과(경계 거리) — 더 가까운 출구 확인 전 전량 자주식");
    if (ord !== "prohibited" && !(lh && lhv === "prohibited") && !mechTransitOut) {
      const caps = [scenario.mechanicalShare, params.mechMaxPercent?.value as number | undefined, lh ? params.lhMechMaxPercent?.value as number | undefined : undefined]
        .filter((v): v is number => typeof v === "number");
      mechanicalCap = Math.min(...caps);
      mechanical = Math.max(0, Math.min(applied - accessible, Math.floor(applied * mechanicalCap / 100)));
      const minStalls = params.mechMinStalls?.value as number | undefined;
      if (minStalls && mechanical < minStalls) {
        conditions.push(`조례상 기계식 최소 ${minStalls}대 미만 (${mechanical}대) → 기계식 불가, 자주식으로 산정`);
        mechanical = 0;
      }
      if (ord === "conditional") conditions.push("조례 기계식 설치 조건부 (연면적·층수 등 비고 확인)");
      if (special03 !== null && lh) warnings.push("LH: 0.3대 완화 적용 시 기계식 설치 지양 기준 확인");
    }
  }
  const self = (applied ? applied - mechanical : 0) + nonResStalls;
  const parkingArea = self * a.selfParkingArea + mechanical * a.mechanicalParkingArea + (mechanical > 0 ? a.mechanicalStaging : 0);
  const equipmentArea = aboveGroundArea > 0 ? Math.max(a.equipmentMin, aboveGroundArea * a.equipmentRatio / 100) : 0;
  const basementPlate = A * a.basementRatio / 100;
  const basementNeeded = parkingArea + equipmentArea;
  const floorsBelow = applied !== null && basementPlate > 0 ? ceil(basementNeeded / basementPlate) : 0;
  const basementArea = applied !== null ? Math.max(basementNeeded, 0) : equipmentArea;
  const totalFloorArea = aboveGroundArea + basementArea;
  if (floorsBelow >= 4) warnings.push(`지하 ${floorsBelow}층 필요: 굴토·공사비 부담 및 LH 지하층 지양 기준 확인`);
  // LH 공고 매입제외: 고층건축물(30층·120m 이상), 지하안전평가 대상(굴착 20m 이상), 60m 초과 내진설계범주 D
  if (lh) {
    const hr = params.lhHighRiseHeight?.value as number | undefined, hf = params.lhHighRiseFloors?.value as number | undefined;
    if ((hr && heightEstimate >= hr) || (hf && floorsAbove >= hf)) blockers.push(`LH 매입제외: 고층건축물(${hf ?? "-"}층 이상 또는 ${hr ?? "-"}m 이상) — 계획 ${floorsAbove}층·${fmt(heightEstimate)}m`);
    const ex = params.lhExcavationDepth?.value as number | undefined;
    const depth = floorsBelow > 0 ? floorsBelow * 3.5 + 1.5 : 0;
    if (ex && depth >= ex) conditions.push(`검토요망: LH 매입제외 — 굴착깊이 약 ${fmt(depth)}m(지하 ${floorsBelow}층×3.5m+기초 1.5m 추정) ≥ ${ex}m면 지하안전평가 대상`);
    const sh = params.lhSeismicHeight?.value as number | undefined;
    if (sh && heightEstimate > sh) conditions.push(`LH: 높이 ${fmt(heightEstimate)}m > ${sh}m — 내진설계범주 'D' 아님을 구조기술사 확인서로 증빙(해당 시 매입제외)`);
  }

  // 면적 배분 (계약면적)
  const otherCommon = (amenityArea + basementArea) * a.otherCommonRatio / 100;
  const typeResults: TypeResult[] = types.map((type, i) => {
    const supplyArea = type.exclusive / farEff;
    const contractArea = scenario.use === "officetel"
      ? type.exclusive / contractEff
      : supplyArea + (residentialGross > 0 ? otherCommon * supplyArea / residentialGross : 0);
    return { type, count: counts[i], exclusive: type.exclusive, supplyArea: r2(supplyArea), contractArea: r2(contractArea) };
  });
  const exclusiveRatio = scenario.use === "officetel" ? contractEff * 100 : farEff * 100;
  if (scenario.use === "officetel") {
    const contractSum = typeResults.reduce((s, t) => s + t.contractArea * t.count, 0);
    if (contractSum > 0 && Math.abs(contractSum - totalFloorArea) / totalFloorArea > 0.15)
      warnings.push(`오피스텔 계약면적 합계 ${fmt(contractSum)}㎡와 총연면적 ${fmt(totalFloorArea)}㎡ 차이 ${fmt(Math.abs(contractSum - totalFloorArea) / totalFloorArea * 100)}%: 전용률 가정 확인`);
  }

  const landscapeRatio = params.landscapeRatio?.value as number | undefined;
  const plannedBcr = A > 0 ? plannedBuildingArea / A * 100 : 0;
  const plannedFar = A > 0 ? aboveGroundArea / A * 100 : 0;
  if (offCap) {
    const spare = legalMaxFloorArea - aboveGroundArea;
    if (offCap < legalMaxFloorArea) conditions.push(`조례: 업무시설(오피스텔) 바닥면적 합계 ${fmt(offCap)}㎡ 미만 → 오피스텔 지상 ${fmt(aboveGroundArea)}㎡로 제한 · 남는 용적률 약 ${fmt(spare)}㎡${lh ? "는 비워둠 (LH: 근린생활시설 매입 안 함 · 근생 포함 시 건물 전체 매입제외 가능)" : "는 근린생활시설 등 다른 용도로 채워야 법정 용적률 도달 (주차·연면적 미반영)"} · 업무시설로 쓰는 지하층 면적도 합산`);
    else conditions.push(`조례: 업무시설(오피스텔) 바닥면적 합계 ${fmt(offCap)}㎡ 미만 (계획 ${fmt(aboveGroundArea)}㎡ · 업무시설로 쓰는 지하층 면적도 합산)`);
  }
  const openSpaceRequired = scenario.use === "officetel" ? aboveGroundArea >= 5000 : false;
  if (openSpaceRequired) conditions.push("오피스텔 바닥면적 5,000㎡ 이상: 공개공지 대상 여부 확인 (법규검토표 공개공지 행)");

  const lhMin = params.lhMinHomes?.value as number | undefined;
  if (lh && lhMin && units < lhMin) conditions.push(`LH 최소 매입 ${lhMin}호 미달 (${units}${word})`);

  const checks: Check[] = [
    { label: "건폐율", limit: `${bcrV}% 이하`, planned: `${fmt(plannedBcr, 2)}%`, ok: plannedBcr <= bcrV + 1e-6 },
    mixedNote
      ? { label: "용적률", limit: `전체 ${fmt(mixedNote.totalFar)}% 이하 · 주거 ${fmt(farV)}% 이하 (${farLabel})`, planned: `전체 ${fmt(plannedFar, 2)}%`, ok: plannedFar <= mixedNote.totalFar + 0.5 }
      : { label: "용적률", limit: `${fmt(farV)}% 이하 (${farLabel})`, planned: `${fmt(plannedFar, 2)}%`, ok: plannedFar <= farV + 1e-6 },
    { label: "층수", limit: floorLimit !== null ? `${floorLimit}층 이하` : "제한 미확정", planned: `지상 ${floorsAbove}층`, ok: floorLimit !== null ? floorsAbove <= floorLimit : null },
    ...(maxHeight ? [{ label: "높이", limit: `${maxHeight}m 이하`, planned: `${fmt(heightEstimate)}m`, ok: heightEstimate <= maxHeight }] : []),
    ...(offCap ? [{ label: "오피스텔 바닥면적", limit: `${fmt(offCap)}㎡ 미만 (조례)`, planned: `${fmt(aboveGroundArea)}㎡`, ok: aboveGroundArea < offCap }] : []),
    ...(lh && lhMin ? [{ label: "LH 최소 호수", limit: `${lhMin}호 이상`, planned: `${units}${word}`, ok: units >= lhMin }] : []),
  ];

  formulas.push(
    buildableCap && buildableCap < A * bcrV / 100
      ? `최대 건축면적 = min(대지 ${fmt(A, 2)}㎡ × 건폐율 ${bcrV}%, 건축한계선 안쪽 ${fmt(buildableCap, 2)}㎡) = ${fmt(maxBuildingArea, 2)}㎡`
      : `최대 건축면적 = 대지 ${fmt(A, 2)}㎡ × 건폐율 ${bcrV}% = ${fmt(maxBuildingArea, 2)}㎡`,
    `법규상 최대 연면적(용적률 산정) = ${fmt(A, 2)}㎡ × ${fmt(farV)}% = ${fmt(legalMaxFloorArea, 2)}㎡`,
    scenario.unitsPerFloor > 0
      ? `계획 건축면적 = min(기준층 ${scenario.unitsPerFloor}${word} × ${fmt(grossPerUnit, 2)}㎡, 최대 건축면적) = ${fmt(plannedBuildingArea, 2)}㎡`
      : `계획 건축면적 = 최대 건축면적 × 배치효율 ${a.floorPlateRatio}% = ${fmt(plannedBuildingArea, 2)}㎡`,
    `${word}당 지상 면적 = 평균 전용 ${fmt(avgExclusive, 2)}㎡ ÷ ${fmt(farEff * 100, 0)}% = ${fmt(grossPerUnit, 2)}㎡`,
    `${word}수 = (연면적 한도${offCap && offCap < legalMaxFloorArea ? ` min(${fmt(legalMaxFloorArea, 2)}, 조례 업무시설 ${fmt(offCap)}㎡ 미만)` : ""} − 부대시설) ÷ ${word}당 면적 → 용적률 기준 ${unitsByFar}${word}${unitsByEnvelope !== null ? `, 층수 기준 ${unitsByEnvelope}${word}` : ""} → ${units}${word}`,
    `계획 가능 연면적(지상) = 주거 ${fmt(residentialGross, 2)}㎡ + 부대시설 ${fmt(amenityArea, 2)}㎡ = ${fmt(aboveGroundArea, 2)}㎡`,
    `지상 층수 = ${fmt(aboveGroundArea, 2)}㎡ ÷ ${fmt(plannedBuildingArea, 2)}㎡ = ${floorsAbove}층`,
    ratio !== undefined && ratio !== null ? `법정 주차 = ${units}${word} × ${ratio}대 = ${legal}대${special03 !== null ? ` / 0.3대 특례 ${special03}대` : ""}`
      : legal !== null ? `법정 주차 = 타입별 전용면적 구간 기준 합계 ${legal}대${special03 !== null ? ` / 0.3대 특례 ${special03}대` : ""}` : "법정 주차 = 기준 미확정",
    applied !== null ? `주차면적 = 자주식 ${self}대 × ${a.selfParkingArea}㎡ + 기계식 ${mechanical}대 × ${a.mechanicalParkingArea}㎡${mechanical ? ` + 대기 ${a.mechanicalStaging}㎡` : ""} = ${fmt(parkingArea, 2)}㎡` : "주차면적 = 산정 보류",
    applied !== null
      ? `지하 소요면적 = 주차 ${fmt(parkingArea, 2)}㎡ + 기계·전기실 ${fmt(equipmentArea, 2)}㎡ = ${fmt(basementNeeded, 2)}㎡ ÷ 지하 계획면적 ${fmt(basementPlate, 2)}㎡ = 지하 ${floorsBelow}층`
      : "지하층 = 법정 주차기준 미확정으로 산정 보류",
  );

  const approvalN = params.approvalThreshold?.value as number | undefined;
  if (approvalN && scenario.use !== "officetel" && units >= approvalN && /한시/.test(farLabel))
    blockers.push(`한시 용적률 완화는 건축법 건축허가 대상만 — ${units}${word} ≥ ${approvalN}세대는 주택법 사업계획승인 대상이라 미적용 (${approvalN - 1}${word} 이하로 줄이거나 다른 완화 경로)`);
  if (approvalN && scenario.use !== "officetel" && units >= approvalN) warnings.push(`주택법 사업계획승인 대상 (${units}${word} ≥ ${approvalN}세대 기준) → 주택건설기준(소음·부대복리·주차 등) 전면 적용`);
  const feasibility: Feasibility = blockers.length ? "blocked" : planOverride ? "hold" : conditions.some((c) => c.startsWith("검토요망")) ? "review" : conditions.length ? "conditional" : "ok";
  return {
    scenario, feasibility, blockers, conditions, missing, warnings, formulas, checks,
    siteArea: A, bcrLimit: bcrV, farApplied: farV, farMode: scenario.farMode, farLabel,
    maxBuildingArea: r2(maxBuildingArea), legalMaxFloorArea: r2(legalMaxFloorArea), plannedBuildingArea: r2(plannedBuildingArea),
    units, unitsByFar, unitsByEnvelope, types: typeResults,
    exclusiveTotal: r2(exclusiveTotal), residentialCommon: r2(residentialCommon), amenityArea: r2(amenityArea),
    aboveGroundArea: r2(aboveGroundArea), floorsAbove, legalFloors: floorLimit, heightEstimate: r2(heightEstimate),
    parking: { ratio: ratio ?? null, legal, special03, applied, self, mechanical, accessible, area: r2(parkingArea), mechanicalCap, nonResidential: nonResStalls },
    equipmentArea: r2(equipmentArea), basementNeeded: r2(basementNeeded), basementPlate: r2(basementPlate), floorsBelow,
    basementArea: r2(basementArea), totalFloorArea: r2(totalFloorArea),
    plannedBcr: r2(plannedBcr), plannedFar: r2(plannedFar), nonResidentialArea: r2(nonResArea), nonResidentialSqmPerStall: nonResSqm,
    landscapeArea: landscapeRatio !== undefined ? r2(A * landscapeRatio / 100) : null,
    exclusiveRatio: r2(exclusiveRatio), openSpaceRequired,
  };
}

/** 최종 건축개요표 (구분 / 계획 내용) */
export function summaryRows(res: ScenarioResult): Array<[string, string]> {
  const s = res.scenario;
  const word = UNIT_WORD[s.use];
  const ok = res.feasibility !== "insufficient" && res.feasibility !== "blocked";
  const v = (n: number, d = 2) => ok ? `${fmt(n, d)}㎡` : "—";
  return [
    ["대지면적", res.siteArea ? `${fmt(res.siteArea, 2)}㎡` : "—"],
    ["건축면적", v(res.plannedBuildingArea)],
    ["건폐율", ok ? `${fmt(res.plannedBcr, 2)}% (법정 ${res.bcrLimit}% 이하)` : "—"],
    ["용적률", ok ? `${fmt(res.plannedFar, 2)}% (${res.farLabel} 이하)` : "—"],
    ["용적률 산정 연면적", v(res.aboveGroundArea)],
    ["법규상 최대 연면적", ok ? `${fmt(res.legalMaxFloorArea, 2)}㎡` : "—"],
    ["지상 연면적", v(res.aboveGroundArea)],
    ["지하 연면적", ok && res.parking.applied !== null ? v(res.basementArea) : "산정 보류"],
    ["총연면적", ok && res.parking.applied !== null ? v(res.totalFloorArea) : "산정 보류"],
    ["규모", ok ? `${res.parking.applied !== null ? `지하 ${res.floorsBelow}층` : "지하 미정"} / 지상 ${res.floorsAbove}층` : "—"],
    ["세대수", ok ? `${res.units}${word}` : "—"],
    ["타입별 구성", ok ? res.types.map((t) => `${t.type.name}(${fmt(t.exclusive, 2)}㎡) ${t.count}${word}`).join(", ") : "—"],
    ["법정주차대수", res.parking.legal !== null ? `${res.parking.legal}대${res.parking.special03 !== null ? ` (0.3대 특례 ${res.parking.special03}대)` : ""}` : "기준 미확정"],
    ["계획주차대수", res.parking.applied !== null ? `자주식 ${res.parking.self}대 / 기계식 ${res.parking.mechanical}대` : "—"],
    ["부대복리시설", v(res.amenityArea)],
    ["조경면적", res.landscapeArea !== null ? `${fmt(res.landscapeArea, 2)}㎡` : "기준 미확정"],
  ];
}

export const FEASIBILITY_LABEL: Record<Feasibility, string> = {
  ok: "법규 충족", conditional: "조건부", review: "검토요망", hold: "보류(상위계획 미반영)", blocked: "불가", insufficient: "근거 부족",
};
