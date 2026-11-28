/**
 * 검증 근거 라이브러리.
 *
 * 공식 원문을 직접 대조해 확인한 지자체·지구단위계획·LH 기준을 "적용 조건"과 함께 보관한다.
 * - 지자체 조례 기준은 관할 + 용도지역이 정확히 일치할 때만 매칭한다.
 * - 지구단위계획 획지 기준은 검토자가 획지번호를 지정했을 때만 매칭한다.
 *   (구역 포함 사실만으로 특정 획지 기준을 일괄 적용하지 않는다)
 * - 행 상태는 원문 대조 결과에 따라 지정되며, 조건이 남은 항목은 candidate로 둔다.
 *
 * 새 지역 근거를 추가할 때는 원문 URL·조항·시행일·발췌문을 반드시 함께 기록한다.
 */
import type { ReviewRow, RuleParams, SourceRef } from "./types";

export interface LibraryContext {
  address: string;      // 정규화 전 주소 (지번 우선)
  zones: string[];      // 정확한 용도지역 이름 목록
  districtPlan: boolean | null;
  blockNo: string;      // 대문자, 공백 제거
  extraParcels?: string[]; // 합필 대상 추가 필지 (전체 주소)
}

export type RowPatch = Partial<Omit<ReviewRow, "id" | "origin">> & { id: string };

export interface LibraryEntry {
  id: string;
  title: string;
  checkedAt: string;
  match: (ctx: LibraryContext) => boolean;
  rows: (ctx: LibraryContext) => RowPatch[];
}

const compact = (v: string) => v.replace(/\s+/g, "");
const inCity = (ctx: LibraryContext, ...names: string[]) => names.some((n) => compact(ctx.address).includes(n));
const singleZone = (ctx: LibraryContext, zone: string) => ctx.zones.length === 1 && compact(ctx.zones[0]) === zone;

// ───────── 서울특별시 ─────────
const SEOUL_PLAN_URL = "https://law.go.kr/ordinInfoP.do?ordinId=2000719";
const SEOUL_PARKING_URL = "https://law.go.kr/LSW/ordinInfoP.do?chrClsCd=010202&gubun=&ordinSeq=2171833";
const seoulPlan = (article: string, excerpt: string, highlights: string[]): SourceRef => ({
  title: "서울특별시 도시계획 조례", article, effectiveDate: "2026-07-13", url: SEOUL_PLAN_URL,
  excerpt, highlights, kind: "ordinance",
});

const seoulSemiIndustrial: LibraryEntry = {
  id: "seoul-semi-industrial",
  title: "서울특별시 준공업지역 (도시계획 조례 제44·50조, 별표 12·17)",
  checkedAt: "2026-11-11",
  match: (ctx) => inCity(ctx, "서울특별시", "서울시") && singleZone(ctx, "준공업지역"),
  rows: (ctx) => [
    {
      id: "plan.use",
      content: "공동주택: 공장부지 등 공동주택 허용기준(별표 17) 충족 시 허용\n오피스텔(업무시설): 별표 12 건축제한 범위 내 허용",
      law: "서울시 도시계획 조례 제33조제11호, 별표 12·17",
      note: "건축물대장상 공장 존재만으로 공장부지 비율·이적지 해당성을 단정하지 않음. 공장비율 산정 후 확정",
      status: "candidate",
      params: { useApartment: "conditional", useUrban: "conditional", useOfficetel: "conditional" },
      sources: [seoulPlan("제33조제11호, 별표 12·17", "준공업지역 안에서 공장부지 등에 공동주택을 건축하는 경우 별표 17의 허용기준에 따른다.", ["별표 17", "공동주택"])],
      missing: "대상지 공장부지 비율(2008년 기준) 및 별표 17 해당 유형",
    },
    {
      id: "plan.bcrfar",
      content: "건폐율 60% 이하\n용적률 250% 이하 (공동주택·오피스텔)",
      law: "서울시 도시계획 조례 제44조, 제50조제2호가목",
      note: ctx.districtPlan ? "지구단위계획구역 검출: 획지 기준 확인 전까지 조례 일반값은 후보" : "지구단위계획 미검출 시 조례 일반값 적용",
      status: ctx.districtPlan ? "candidate" : "verified",
      params: { bcr: 60, far: 250 },
      sources: [
        seoulPlan("제44조", "준공업지역: 60퍼센트 이하", ["60퍼센트"]),
        seoulPlan("제50조제2호가목", "준공업지역: 공동주택·노인복지주택·오피스텔·다중생활시설 250퍼센트 이하", ["250퍼센트", "공동주택", "오피스텔"]),
      ],
    },
    {
      id: "plan.relax",
      content: "① 매입임대(시행령 제2조제1항제6호): 300% 이하\n② ①+공공임대(같은 항 제2~4호) 추가공급: 400%까지 (완화분의 50% 공공임대)\n※ LH·SH 직접 건설 공공임대는 마목 400% (매입약정은 해당 없음)",
      law: "서울시 도시계획 조례 제50조제2호바목·마목",
      note: "매입약정은 '직접 건설'(마목)이 아니라 매입임대(바목) 경로. 250%(가목)와 300%·400%(바목)는 별개 경로",
      status: "candidate",
      params: {
        relaxedFar: 300,
        relaxedFarOptions: [
          { far: 300, label: "매입임대 (바목 본문)", condition: "공공주택 특별법 시행령 제2조제1항제6호 공공임대주택(매입임대) 해당" },
          { far: 400, label: "공공임대 추가공급 (바목 단서)", condition: "같은 항 제2~4호 공공임대 추가공급, 300% 초과 완화분의 50%를 공공임대로 공급" },
        ],
      },
      sources: [seoulPlan("제50조제2호바목",
        "「공공주택 특별법 시행령」 제2조제1항제6호에 따른 공공임대주택: 300퍼센트. 다만, 「공공주택 특별법 시행령」 제2조제1항제2호부터 제4호까지의 공공임대주택을 추가로 공급하는 경우 400퍼센트까지 할 수 있다. 이 경우 완화되는 용적률의 100분의 50에 해당하는 면적을 공공임대주택으로 공급하여야 한다.",
        ["제2조제1항제6호에 따른 공공임대주택: 300퍼센트", "추가로 공급하는 경우 400퍼센트까지 할 수 있다", "완화되는 용적률의 100분의 50에 해당하는 면적을 공공임대주택으로 공급하여야 한다"]),
        seoulPlan("제50조제2호마목",
        "「공공주택 특별법 시행령」제2조제1항제2호부터 제5호까지의 공공임대주택 및 같은 법 시행령 제4조제1호의 공공준주택을 시장, 한국토지주택공사 또는 서울주택도시공사가 직접 건설하여 공급하는 경우: 400퍼센트",
        ["직접 건설하여 공급하는 경우: 400퍼센트"])],
      missing: "매입임대 해당성 및 추가 공공임대 공급계획",
    },
    {
      id: "extra.factory",
      group: "공장부지 공동주택",
      section: "extra",
      content: "공장부지·이적지 비율에 따른 공동주택 허용기준 및 지구단위계획 수립 요건 검토",
      law: "서울시 도시계획 조례 별표 17",
      note: "공장비율 산정(건축물대장·공장등록), 산업시설 확보 의무 여부 확인",
      status: "candidate",
      sources: [seoulPlan("별표 17", "준공업지역 안에서의 공동주택 허용기준", ["공동주택 허용기준"])],
    },
    {
      id: "park.ordinance",
      group: "주차", sub: "조례 기준",
      section: "parking",
      content: "주택·오피스텔 부설주차장 설치기준 (별표 2), 비주거 혼합 시 용도별 합산",
      law: "서울시 주차장 설치 및 관리 조례 제20·21조, 별표 2·3",
      note: "주거용도 대수는 별표 2 원문을 자동 판독해 아래 행에 반영",
      status: "candidate",
      sources: [{ title: "서울특별시 주차장 설치 및 관리 조례", article: "제20조, 별표 2", effectiveDate: "2026-10-01", url: SEOUL_PARKING_URL, kind: "ordinance" }],
    },
  ],
};

// ───────── 청주시 ─────────
const CHEONGJU_PLAN_URL = "https://law.go.kr/ordinSc.do?menuId=3&nwYn=1&query=%EC%B2%AD%EC%A3%BC%EC%8B%9C+%EB%8F%84%EC%8B%9C%EA%B3%84%ED%9A%8D+%EC%A1%B0%EB%A1%80";
const CHEONGJU_PARKING_URL = "https://www.law.go.kr/LSW/ordinInfoR.do?ordinSeq=2170297";

const cheongjuCommercial: LibraryEntry = {
  id: "cheongju-general-commercial",
  title: "청주시 일반상업지역 (도시계획 조례 제61·67조)",
  checkedAt: "2026-11-11",
  match: (ctx) => inCity(ctx, "청주시") && singleZone(ctx, "일반상업지역"),
  rows: (ctx) => [{
    id: "plan.bcrfar",
    content: "건폐율 80% 이하\n용적률 1,000% 이하 (조례 일반기준)",
    law: "청주시 도시계획 조례 제61조, 제67조",
    note: ctx.districtPlan ? "지구단위계획구역: 획지별 기준이 우선하며 조례 일반값은 획지 확인 전 후보" : "지구단위계획 미검출",
    status: ctx.districtPlan ? "candidate" : "verified",
    params: { bcr: 80, far: 1000 },
    sources: [
      { title: "청주시 도시계획 조례", article: "제61조", effectiveDate: "2026-09-23", url: CHEONGJU_PLAN_URL, excerpt: "일반상업지역: 80퍼센트 이하", highlights: ["80퍼센트"], kind: "ordinance" },
      { title: "청주시 도시계획 조례", article: "제67조", effectiveDate: "2026-09-23", url: CHEONGJU_PLAN_URL, excerpt: "일반상업지역: 1천퍼센트 이하", highlights: ["1천퍼센트"], kind: "ordinance" },
    ],
  }],
};

const cheongjuParking: LibraryEntry = {
  id: "cheongju-mechanical",
  title: "청주시 주차장 조례 기계식 기준 (2026.09.23 개정)",
  checkedAt: "2026-11-12",
  match: (ctx) => inCity(ctx, "청주시"),
  rows: () => [{
    id: "park.mech.ord",
    content: "기계식주차장은 30대 이상 설치하는 경우에 한해 허용, 건축물 내부 방향전환장치 원칙\n종전 자주식 비율 의무 삭제",
    law: "청주시 주차장 조례 제15조제3항·제4항, 별표 7",
    note: "구 조례의 50% 자주식 의무 문구를 현행으로 사용하지 않음. LH 인수기준은 별도",
    status: "verified",
    params: { mechApartment: "allowed", mechUrban: "allowed", mechOfficetel: "allowed", mechMinStalls: 30 },
    sources: [{ title: "청주시 주차장 조례", article: "제15조제3항", effectiveDate: "2026-09-23", url: CHEONGJU_PARKING_URL, excerpt: "기계식주차장은 30대 이상 설치하는 경우에만 설치할 수 있다.", highlights: ["30대 이상"], kind: "ordinance" }],
  }],
};

// ───────── 오송바이오폴리스 지구단위계획 ─────────
const OSONG_GUIDE_URL = "https://cjic.cheongju.go.kr/DATA/download/cic/cts226_file.pdf";
const osongBlock = (ctx: LibraryContext) => /^C(0[1-9]|1[0-8])$/.test(ctx.blockNo);
const osongBiopolis: LibraryEntry = {
  id: "osong-biopolis",
  title: "오송바이오폴리스지구 지구단위계획 시행지침 (C01~C18 상업·업무시설용지)",
  checkedAt: "2026-11-11",
  // 오송1산단(오송생명과학단지: 만수리·연제리)은 별도 계획이므로 제외
  match: (ctx) => inCity(ctx, "청주시", "오송읍") && compact(ctx.address).includes("오송읍") && !osong1Area(ctx),
  rows: (ctx) => {
    const plan: RowPatch = {
      id: "plan.district",
      content: ctx.blockNo
        ? `오송바이오폴리스지구 지구단위계획 · 획지 ${ctx.blockNo} (검토자 지정)`
        : "오송바이오폴리스지구 지구단위계획구역 해당 가능 · 획지번호 미확인",
      law: "청주시 오송2산단(오송바이오폴리스) 지구단위계획 시행지침 제4조·제27~29조",
      note: ctx.blockNo ? "획지번호는 결정도·지적중첩으로 재확인. 건축한계선·차량출입불허구간은 시행지침도 대조" : "결정도에서 획지번호(C/D/E 계열) 확인 후 입력해야 획지 기준이 적용됨",
      status: ctx.blockNo ? "user" : "candidate",
      sources: [{ title: "오송바이오폴리스지구 지구단위계획 시행지침", article: "제4조제4항, 제29조", url: OSONG_GUIDE_URL, kind: "plan" }],
      missing: ctx.blockNo ? undefined : "해당 필지 획지번호",
    };
    if (!osongBlock(ctx)) return [plan];
    const floors = Number(ctx.blockNo.slice(1)) <= 6 ? 15 : 10;
    return [plan, {
      id: "plan.use",
      content: "C계열 상업·업무시설용지: 공동주택 허용용도 미열거(불허), 오피스텔 용도 불허 명시",
      law: "오송바이오폴리스지구 지구단위계획 시행지침 제27조",
      note: "일반상업지역 용도지역만으로 주거·오피스텔을 허용하지 않음. 획지 기준이 조례에 우선",
      status: "user",
      params: { useApartment: "prohibited", useUrban: "prohibited", useOfficetel: "prohibited" },
      sources: [{ title: "오송바이오폴리스지구 지구단위계획 시행지침", article: "제27조", url: OSONG_GUIDE_URL, excerpt: "C01~C18 상업·업무시설용지 … 오피스텔 용도는 불허한다.", highlights: ["오피스텔 용도는 불허"], kind: "plan" }],
    }, {
      id: "plan.bcrfar",
      content: `건폐율 80% 이하\n용적률 1,000% 이하 (획지 ${ctx.blockNo})`,
      law: "오송바이오폴리스지구 지구단위계획 시행지침 제28조",
      note: "조례 일반값과 같은 수치이나 근거는 획지 기준",
      status: "user",
      params: { bcr: 80, far: 1000 },
      sources: [{ title: "오송바이오폴리스지구 지구단위계획 시행지침", article: "제28조", url: OSONG_GUIDE_URL, excerpt: "C01~C18: 건폐율 80% 이하, 용적률 1,000% 이하, 최고층수 C01~C06 15층, C07~C18 10층", highlights: ["80%", "1,000%", `${floors}층`], kind: "plan" }],
    }, {
      id: "plan.height",
      content: `최고층수 ${floors}층 (획지 ${ctx.blockNo})`,
      law: "오송바이오폴리스지구 지구단위계획 시행지침 제28조",
      note: "C01~C06 15층 / C07~C18 10층",
      status: "user",
      params: { maxFloors: floors },
      sources: [{ title: "오송바이오폴리스지구 지구단위계획 시행지침", article: "제28조", url: OSONG_GUIDE_URL, excerpt: "최고층수 C01~C06 15층, C07~C18 10층", highlights: [`${floors}층`], kind: "plan" }],
    }];
  },
};

// ───────── 오송생명과학단지(오송1산단) 지구단위계획 ─────────
// 원문: 오송생명과학단지 개발사업 지구단위계획구역 및 지구단위계획 결정조서·시행지침 (2017.1)
//  - 결정조서 p.30 상업용지 가구·획지별 지번, p.38 건축물 기준
//  - 시행지침 제30조(획지), 제31조 <표7> 상업용지 허용·불허용도
// 대전국토청 고시 제2025-141호 실시계획(변경)에서 상업용지는 "변경없음"
const OSONG1_PLAN_URL = "https://cjic.cheongju.go.kr/DATA/download/cic/cts225_file.pdf";
const osong1Area = (ctx: LibraryContext) => inCity(ctx, "오송읍") && /(만수리|연제리)/.test(compact(ctx.address));
/** 결정조서 p.30 상업용지 획지별 지번 (부번 없는 본번만) */
const OSONG1_LOTS: Record<string, string> = (() => {
  const table: [string, string, number[]][] = [
    ["상업3-12", "만수리", [519, 520, 521, 522, 523, 524]],
    ["상업3-13", "만수리", [530, 531, 532, 533, 534, 535]],
    ["상업3-14", "만수리", [537, 538]],
    ["상업3-15", "만수리", [539, 540, 541, 542, 543, 544, 545, 546]],
    ["상업3-16", "만수리", [525, 526, 528, 529]],
    ["상업4-1", "연제리", [832, 833, 834, 835]],
    ["상업4-2", "만수리", [846, 847, 848, 849]],
    ["상업4-3", "만수리", [858, 859, 860]],
    ["상업4-4", "만수리", [862, 863, 864, 865]],
    ["상업4-5", "만수리", [866, 867, 869, 870]],
    ["상업4-6", "만수리", [850, 851, 852, 853, 854, 855, 856, 857]],
  ];
  const out: Record<string, string> = {};
  for (const [blk, ri, lots] of table) for (const n of lots) out[`${ri}${n}`] = blk;
  return out;
})();
export function osong1BlockOf(address: string): string {
  const m = compact(address).match(/(만수리|연제리)(?:산)?(\d+)(-\d+)?(?!\d)/);
  if (!m || m[3]) return "";
  return OSONG1_LOTS[`${m[1]}${m[2]}`] ?? "";
}
const OSONG1_LOT_AREA: Record<string, number> = { "만수리866": 513.7, "만수리867": 459.9, "만수리869": 460.6, "만수리870": 514.6 };
// 최신 결정: 국토교통부고시 제2018-698호(관보 제19383호, 2018.11.21) 오송생명과학단지 산업단지계획 변경 —
// 지구단위계획 결정(변경)조서에 상업용지 가구·획지와 건축물 용도·건폐율·용적률이 다시 실림. 2017.1 결정조서의 C1 1,300%는 이 고시의 1,000%로 대체됨.
const OSONG1_GOSI_2018_URL = "https://gwanbo.go.kr";
const osong1Gosi = (article: string, excerpt?: string, highlights?: string[]): SourceRef =>
  ({ title: "국토교통부고시 제2018-698호 오송생명과학단지 산업단지계획 변경 (관보 제19383호, 2018.11.21)", article, url: OSONG1_GOSI_2018_URL, effectiveDate: "2018-11-21", excerpt, highlights, kind: "plan" });
const osong1 = (article: string, excerpt?: string, highlights?: string[]): SourceRef =>
  ({ title: "오송생명과학단지 지구단위계획 결정조서·시행지침 (2017.1)", article, url: OSONG1_PLAN_URL, excerpt, highlights, kind: "plan" });

const osong1Plan: LibraryEntry = {
  id: "osong1-life-science",
  title: "오송생명과학단지(오송1산단) 지구단위계획 상업용지",
  checkedAt: "2026-11-15",
  match: (ctx) => inCity(ctx, "청주시") && osong1Area(ctx),
  rows: (ctx) => {
    const auto = osong1BlockOf(ctx.address);
    const block = ctx.blockNo || auto;
    const lotKey = (compact(ctx.address).match(/(만수리|연제리)(\d+)(?!\d|-)/) ?? []).slice(1).join("");
    const lotArea = OSONG1_LOT_AREA[lotKey];
    // 합필: 추가 필지들의 획지·면적
    const extra = (ctx.extraParcels ?? []).map((a) => ({ a, blk: osong1BlockOf(a), key: (compact(a).match(/(만수리|연제리)(\d+)(?!\d|-)/) ?? []).slice(1).join("") }));
    const merged = extra.length > 0;
    const blocks = [...new Set([block, ...extra.map((e) => e.blk)].filter(Boolean))];
    const areas = [lotArea, ...extra.map((e) => OSONG1_LOT_AREA[e.key])];
    const mergedArea = merged && areas.every((v) => typeof v === "number") ? Math.round(areas.reduce((x, y) => x! + y!, 0)! * 10) / 10 : null;
    const blockAll = block === "상업4-5" && merged && extra.length === 3 && blocks.length === 1;
    const mergeLine = !merged ? "" : blocks.length === 1 && extra.every((e) => e.blk)
      ? `\n합필 ${extra.length + 1}필지 · 모두 동일 획지(${block})${mergedArea ? ` · 결정조서 면적 합계 ${mergedArea.toLocaleString()}㎡` : ""}${blockAll ? " = 획지 전체" : ""}`
      : `\n합필 ${extra.length + 1}필지 · 획지 ${[block || "미확인", ...extra.map((e) => e.blk || "미확인")].join(" / ")} — 획지 간 합병 시 넓은 도로에 접한 필지의 지침 적용(시행지침 제30조)`;
    const plan: RowPatch = {
      id: "plan.district",
      content: block
        ? `오송생명과학단지 지구단위계획구역 · ${block.replace(/-(\d+)$/, " 가구 획지 $1번")}${ctx.blockNo ? " (검토자 지정)" : " (결정조서 지번 대조)"}` + (lotArea && !merged ? `\n결정조서 획지면적 ${lotArea.toLocaleString()}㎡` : "") + mergeLine
        : "오송생명과학단지 지구단위계획구역 · 결정조서에서 해당 지번의 가구·획지 미확인",
      law: "국토교통부고시 제2018-698호 지구단위계획 결정(변경)조서(상업용지 가구·획지), 시행지침 제30조",
      note: "획지 분할 불가 · 합병 허용(넓은 도로 접 필지의 지침 적용, 도로폭 같으면 강화된 규정). 대전국토청 고시 제2025-141호 실시계획 변경에서 상업용지 변경없음",
      status: block ? "verified" : "candidate",
      sources: [osong1Gosi("지구단위계획 결정(변경)조서 라) 상업용지 (관보 p.90~91)", block === "상업4-5" ? "상업4 5 1,948.8 — 만수리 866 513.7 / 867 459.9 / 869 460.6 / 870 514.6" : undefined, block === "상업4-5" ? ["1,948.8"] : undefined), osong1("결정조서 상업용지 (p.30), 시행지침 제30조", block === "상업4-5" ? "상업4 ⑤ 1,948.8㎡ — 만수리 866 513.7 / 867 459.9 / 869 460.6 / 870 514.6" : undefined, block === "상업4-5" ? ["⑤", "1,948.8"] : undefined)],
      missing: block ? undefined : "해당 필지 가구·획지번호",
    };
    if (!/^상업4-[1-6]$/.test(block)) return [plan];
    return [plan, {
      id: "zone.industrial-complex",
      content: "· 국가산업단지 (포함) — 오송생명과학단지\n· 대상지는 단지 내 상업용지(지원시설 성격) · 건축물 용도·밀도는 산업단지 지구단위계획(시행지침 제31조)으로 확인 완료\n· 남은 확인: 산업단지 관리기본계획상 지원시설구역 입주업종 제한 여부(관리기관 문의)",
      law: "산업입지 및 개발에 관한 법률 · 산업집적활성화 및 공장설립에 관한 법률(관리기본계획)",
      note: "용도(공동주택 불허·오피스텔 허용)와 밀도는 지구단위계획 원문으로 확정 · 관리기본계획은 업종 제한만 확인하면 됨",
      status: "candidate",
      sources: [osong1("시행지침 제31조 <표7>")],
      missing: "관리기본계획 지원시설구역 입주업종",
    }, {
      id: "plan.use",
      content: "상업용지 C1: 일반상업지역 건축가능 건축물 허용\n불허: 단독 및 공동주택(도시형생활주택 포함), 격리병원·장례식장, 관람장·동식물원, 숙박·위락(일부 가구만 허용)\n오피스텔(업무시설)은 불허용도에 없음 → 허용",
      law: "오송생명과학단지 지구단위계획 시행지침 제31조 <표7>",
      note: "지구단위계획 불허용도가 조례 허용용도에 우선. 공동주택이 불허이므로 주상복합·도생 시나리오 불가",
      status: "verified",
      params: { useApartment: "prohibited", useUrban: "prohibited", useOfficetel: "allowed" },
      sources: [osong1("시행지침 제31조 <표7> (PDF p.63)", "C1 … 일반상업 지역에서 건축 가능한 건축물 / 불허용도 ∙ 단독 및 공동주택 …", ["단독 및 공동주택"])],
    }, {
      id: "plan.bcrfar",
      content: `건폐율 80% 이하\n용적률 1,000% 이하 (${block}, C1)`,
      law: "국토교통부고시 제2018-698호 건축물 용도·건폐율·용적률 결정(변경)조서 (상업4 ①~⑥)",
      note: "2017.1 결정조서·시행지침 <표7>의 C1 1,300%는 2018.11.21 고시에서 1,000%로 결정 — 최신 고시 적용",
      status: "verified",
      params: { bcr: 80, far: 1000 },
      sources: [
        osong1Gosi("5) 건축물 결정(변경)조서 — 상업4 (관보 p.97)", "용도 C1 · 건폐율 80% 이하 · 용적률 1,000% 이하 · 높이(층) - · 건축선 건축한계선 : 1m, 2m", ["80% 이하", "1,000% 이하"]),
        osong1("시행지침 제31조 <표7> (구 기준)", "C1 … 80 이하 1300 이하", ["1300 이하"]),
      ],
    }, {
      id: "plan.height",
      content: "최고높이 지정 없음 (C1)\n건축한계선 1m·2m 지정 구간 — 결정도 확인",
      law: "국토교통부고시 제2018-698호 건축물 결정(변경)조서 (상업4)",
      note: "높이는 건축법·일조 등 일반 기준 적용",
      status: "verified",
      sources: [osong1Gosi("5) 건축물 결정(변경)조서 — 상업4 (관보 p.97)", "높이(층) - · 건축선 건축한계선 : 1m, 2m", ["건축한계선 : 1m, 2m"])],
    }];
  },
};

// ───────── 서울특별시 상업지역 주거복합 · 주거지역 임대주택 용적률 완화 ─────────
// 원문: 서울특별시 도시계획 조례(시행 2026.7.13) 제33조·제48조·제50조제1호·제51조제1항제1호, 별표 9, 별표 16(개정 2025.5.19)
const seoulOrd = (article: string, excerpt?: string, highlights?: string[]): SourceRef =>
  ({ title: "서울특별시 도시계획 조례", article, url: SEOUL_PLAN_URL, effectiveDate: "2026-07-13", excerpt, highlights, kind: "ordinance" });
const SEOUL_COMMERCIAL_FAR: Record<string, number> = { 중심상업지역: 1000, 일반상업지역: 800, 근린상업지역: 600 };
const seoulDowntown = (ctx: LibraryContext) => inCity(ctx, "종로구", "서울특별시중구");
const seoulCommercialMixed: LibraryEntry = {
  id: "seoul-commercial-mixed",
  title: "서울특별시 상업지역 주거복합 (도시계획 조례 제50조제1호, 별표 16)",
  checkedAt: "2026-11-28",
  match: (ctx) => inCity(ctx, "서울특별시", "서울시") && ctx.zones.length === 1 && compact(ctx.zones[0]) in SEOUL_COMMERCIAL_FAR,
  rows: (ctx) => {
    const zone = compact(ctx.zones[0]);
    const far = SEOUL_COMMERCIAL_FAR[zone];
    const annexNo = zone === "중심상업지역" ? 8 : zone === "일반상업지역" ? 9 : 10;
    // 별표 16 나목: 중심상업·서울도심 제외 일반상업 600%. 서울도심(종로·중구) 일반상업은 500% — 그 외 상업지역은 가목 400%만
    const relaxedCap = zone === "일반상업지역" && !seoulDowntown(ctx) ? 600 : null;
    return [{
      id: "plan.use",
      content: [
        `· 공동주택·도시형생활주택만으로 짓는 건물: 불가 (별표 ${annexNo} 건축할 수 없는 건축물)`,
        `· 주거복합(공동주택 + 주거 외 용도)으로 지으면 가능: 주거 외 용도 연면적 10% 이상(오피스텔 등 준주택은 주거 외 용도로 안 침), 주거용 부분 용적률 400% 이하${relaxedCap ? ` (임대주택 추가 확보 시 ${relaxedCap}%)` : ""}`,
        "· 오피스텔(업무시설): 허용",
      ].join("\n"),
      law: `서울특별시 도시계획 조례 제33조, 별표 ${annexNo}·별표 16, 제50조제1호`,
      note: `별표 ${annexNo} '공동주택(별표 16에 따라 공동주택과 주거용 외의 용도가 복합된 것은 제외한다)'는 공동주택 단독은 금지하고 주거복합은 금지 대상에서 뺀다는 뜻`,
      status: "verified",
      params: { useApartment: "conditional", useUrban: "conditional", useOfficetel: "allowed", residentialFarCap: 400, nonResidentialMinRatio: 10, ...(relaxedCap ? { residentialFarCapRelaxed: relaxedCap } : {}) },
      sources: [
        seoulOrd(`별표 ${annexNo}`, "「건축법 시행령」 별표 1 제2호의 공동주택(별표 16에 따라 공동주택과 주거용 외의 용도가 복합된 것은 제외한다)", ["복합된 것은 제외한다"]),
        seoulOrd("별표 16 제1호·제2호가목", "주거용 외의 용도로 사용되는 부분의 면적(부대시설의 면적을 포함한다)은 전체 연면적의 10퍼센트(의무 비율) 이상 … 주거용으로 사용되는 부분의 용적률(주거용 부대시설의 용적률을 포함한다)은 400퍼센트 이하", ["10퍼센트", "400퍼센트 이하"]),
      ],
    }, {
      id: "plan.relax",
      content: relaxedCap
        ? `주거복합: 임대주택 추가 확보 시 주거용 용적률 400% → ${relaxedCap}% (늘어나는 용적률의 1/2을 임대주택으로) · 전체 용적률은 ${far}% 이내\n임대주택 용적률 완화(제51조제1항제1호)는 주거지역·준주거지역만 해당 → ${zone} 비해당`
        : `주거복합 주거용 용적률 400% (별표 16 가목) · 임대 확보에 따른 주거용 상향(나목)은 ${zone === "중심상업지역" ? "중심상업지역 제외" : "서울도심 일반상업(500%)·근린상업에 해당하는지에 따름"}\n임대주택 용적률 완화(제51조제1항제1호)는 주거지역·준주거지역만 해당`,
      law: "서울특별시 도시계획 조례 별표 16 제2호나목, 제51조제1항제1호",
      note: "위원회 인정 용도 도입·재정비촉진지구 등(별표 16 다·라목)은 심의 사항이라 자동 적용하지 않음",
      status: "verified",
      sources: [seoulOrd("별표 16 제2호나목", "임대주택 추가 확보 시(증가하는 용적률의 2분의1에 해당하는 용적률) 주거용으로 사용되는 부분의 용적률은 중심상업지역 및 서울도심을 제외한 일반상업지역은 600퍼센트 이하", ["600퍼센트 이하"])],
    }];
  },
};

const SEOUL_RESIDENTIAL_FAR: Record<string, number> = { 제1종전용주거지역: 100, 제2종전용주거지역: 120, 제1종일반주거지역: 150, 제2종일반주거지역: 200, 제3종일반주거지역: 250, 준주거지역: 400 };
const seoulRentalRelax: LibraryEntry = {
  id: "seoul-rental-relax",
  title: "서울특별시 임대주택 용적률 완화 (도시계획 조례 제51조제1항제1호)",
  checkedAt: "2026-11-28",
  match: (ctx) => inCity(ctx, "서울특별시", "서울시") && ctx.zones.length === 1 && compact(ctx.zones[0]) in SEOUL_RESIDENTIAL_FAR,
  rows: (ctx) => {
    const zone = compact(ctx.zones[0]);
    const base = SEOUL_RESIDENTIAL_FAR[zone];
    const opt = (pct: number, years: number) => ({ far: Math.round(base * (1 + pct / 100)), label: `임대의무 ${years}년 이상`, condition: `공공·민간임대주택 추가 건설, 임대의무기간 ${years}년 이상 (제48조 용적률 ${base}%의 ${pct}% 가산)` });
    const options = [opt(20, 20), opt(15, 10), opt(10, 5)];
    return [{
      id: "plan.relax",
      content: `${zone} 기본 ${base}% → 임대주택 추가 건설 시\n· 임대의무 20년 이상: ${options[0].far}%\n· 10년 이상: ${options[1].far}%\n· 5년 이상: ${options[2].far}%`,
      law: "서울특별시 도시계획 조례 제51조제1항제1호 (영 제85조제3항제1호)",
      note: ctx.districtPlan ? "지구단위계획구역은 계획에서 정한 용적률이 우선" : "LH 매입임대(공공주택 특별법 공공임대) 해당 시 적용",
      status: "verified",
      params: { relaxedFarOptions: options, relaxedFar: options[0].far },
      sources: [seoulOrd("제51조제1항제1호", "가.임대의무기간이 20년 이상인 경우: 제48조에 따른 용적률의 20퍼센트 나.임대의무기간이 10년 이상인 경우: 제48조에 따른 용적률의 15퍼센트 다.임대의무기간이 5년 이상인 경우: 제48조에 따른 용적률의 10퍼센트", ["20퍼센트", "15퍼센트", "10퍼센트"])],
    }];
  },
};

// ───────── 의정부시 (사용자 법규검토표 기준) ─────────
const UIJEONGBU_PLAN_URL = "https://www.law.go.kr/ordinSc.do?menuId=3&query=" + encodeURIComponent("의정부시 도시계획 조례");
const UIJEONGBU_BUILDING_URL = "https://www.law.go.kr/ordinSc.do?menuId=3&query=" + encodeURIComponent("의정부시 건축 조례");
const UIJEONGBU_PARKING_URL = "https://www.law.go.kr/LSW/ordinInfoP.do?ordinSeq=2107023";
const ujb = (title: string, article: string, url: string, excerpt?: string, highlights?: string[]): SourceRef =>
  ({ title, article, url, excerpt, highlights, kind: "ordinance" });

const uijeongbu2nd: LibraryEntry = {
  id: "uijeongbu-2nd-general",
  title: "의정부시 제2종일반주거지역 (사용자 법규검토표 가능동 75-1 기준)",
  checkedAt: "2026-11-13",
  match: (ctx) => inCity(ctx, "의정부시") && singleZone(ctx, "제2종일반주거지역"),
  rows: (ctx) => [
    {
      id: "plan.use",
      content: "나. 「건축법 시행령」 별표 1 제2호의 공동주택\n파. 별표 1 제14호 업무시설 중 오피스텔 등으로서 해당 용도 바닥면적 합계 3천㎡ 미만",
      law: "의정부시 도시계획 조례 제26조, 별표 4",
      note: "용적률 250%(완화 시 300%) 충족 시 3,000㎡ 초과 오피스텔 설치 불가",
      status: "user",
      params: { useApartment: "allowed", useUrban: "allowed", useOfficetel: "conditional" },
      sources: [ujb("의정부시 도시계획 조례", "제26조, 별표 4", UIJEONGBU_PLAN_URL, "오피스텔·금융업소·사무소로서 해당 용도에 쓰이는 바닥면적의 합계가 3천제곱미터 미만인 것", ["3천제곱미터 미만"])],
    },
    {
      id: "plan.bcrfar",
      content: "건폐율 60% 이하\n용적률 250% 이하",
      law: "의정부시 도시계획 조례 제42조, 제46조제1항",
      note: ctx.districtPlan ? "지구단위계획구역 검출: 획지 기준 확인 필요" : "",
      status: ctx.districtPlan ? "candidate" : "user",
      params: { bcr: 60, far: 250 },
      sources: [ujb("의정부시 도시계획 조례", "제42조", UIJEONGBU_PLAN_URL, "제2종일반주거지역: 60퍼센트 이하", ["60퍼센트"]), ujb("의정부시 도시계획 조례", "제46조제1항", UIJEONGBU_PLAN_URL, "제2종일반주거지역: 250퍼센트 이하", ["250퍼센트"])],
    },
    {
      id: "plan.relax",
      content: "조건 충족 시 기본 용적률의 120% 범위, 최대 300% 검토",
      law: "의정부시 도시계획 조례 제46조제3·4항",
      note: "공공임대 해당성·완화 요건 확인 후 적용",
      status: "candidate",
      params: { relaxedFar: 300 },
      sources: [ujb("의정부시 도시계획 조례", "제46조제3·4항", UIJEONGBU_PLAN_URL, "기본 용적률의 120퍼센트 이하의 범위", ["120퍼센트"])],
      missing: "공공임대 완화 적용요건 충족 여부",
    },
    {
      id: "bld.sunlight",
      content: "10m 이하 1.5m, 초과 부분 H/2",
      law: "의정부시 건축조례 제43조",
      note: "",
      status: "user",
      sources: [ujb("의정부시 건축 조례", "제43조", UIJEONGBU_BUILDING_URL)],
    },
    {
      id: "bld.setback",
      content: "건축선으로부터 띄어야 하는 거리: 3m 이상(공동주택) / 폭 12m 이상 도로: 1m 이상(오피스텔)\n인접대지경계선으로부터 띄어야 하는 거리: 3m 이상(공동주택) / 0.5m 이상(오피스텔)",
      law: "의정부시 건축조례 제45조",
      note: "",
      status: "user",
      sources: [ujb("의정부시 건축 조례", "제45조", UIJEONGBU_BUILDING_URL)],
    },
    {
      id: "park.mech.ord",
      content: "제2·3종일반주거지역은 공동주택 제외, 연면적 1,000㎡ 이상 또는 5층 이상에 적용 가능\n주차대수의 20% 이하, 기계식 20대 미만 설치 불가",
      law: "의정부시 주차장조례 제11조의2",
      note: "공동주택 기계식 설치 불가",
      status: "user",
      params: { mechApartment: "prohibited", mechUrban: "prohibited", mechOfficetel: "conditional", mechMaxPercent: 20, mechMinStalls: 20 },
      sources: [ujb("의정부시 주차장 설치 및 관리 조례", "제11조의2", UIJEONGBU_PARKING_URL, "제2종일반주거지역 및 제3종일반주거지역의 공동주택은 제외 … 주차대수의 100분의 20 이하", ["공동주택은 제외", "100분의 20"])],
    },
    {
      id: "park.apartment",
      content: "조례상 전용면적 기준 및 세대당 최소대수 적용. 46㎡형은 1.0대/세대 우선 검토",
      law: "의정부시 주차장조례 별표 3",
      note: "",
      status: "user",
      params: { parkingApartment: 1.0 },
      sources: [ujb("의정부시 주차장 설치 및 관리 조례", "별표 3", UIJEONGBU_PARKING_URL)],
    },
  ],
};

export const LIBRARY: LibraryEntry[] = [seoulSemiIndustrial, seoulCommercialMixed, seoulRentalRelax, cheongjuCommercial, cheongjuParking, osongBiopolis, osong1Plan, uijeongbu2nd];

/** 결정조서 지번 대조로 획지를 자동 확정할 수 있는 구역의 획지번호 (없으면 "") */
export function autoBlockOf(address: string): string {
  return inCity({ address, zones: [], districtPlan: null, blockNo: "" }, "오송읍") ? osong1BlockOf(address) : "";
}

export function matchLibrary(ctx: LibraryContext): LibraryEntry[] {
  return LIBRARY.filter((entry) => entry.match(ctx));
}

export function applyParamsFromLibrary(rows: RowPatch[]): RuleParams {
  return rows.reduce<RuleParams>((acc, row) => ({ ...acc, ...(row.params ?? {}) }), {});
}
