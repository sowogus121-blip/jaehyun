import { describe, expect, it } from "vitest";
import type { SiteReviewResult } from "../lib/types";
import { buildRows, mergeRows } from "../lib/review/build-rows";
import { zoneRatio } from "../lib/review/articles";
import { resolveParams, candidateParams } from "../lib/review/params";
import type { ReviewRow, SiteInput } from "../lib/review/types";
import { DEFAULT_ASSUMPTIONS, defaultScenario, runScenario, summaryRows } from "../lib/massing/engine";
import { emphasizeNumbers, highlightRuns } from "../lib/report/format";
import { loadProjects, migrateLegacy, newProject, applyReview, STORE_KEY, MIGRATED_KEY } from "../lib/project/store";

function review(opts: { address: string; zone: string; area: number; districtPlan?: boolean; articles?: SiteReviewResult["ordinanceArticleCandidates"]; ordinances?: string[] }): SiteReviewResult {
  return {
    status: "partial", reviewStage: "source-discovery", sourceDiscoveryComplete: true, applicationAssessmentComplete: false,
    checkedAt: "2026-11-13T00:00:00.000Z",
    location: { address: opts.address, parcelAddress: opts.address, x: "127", y: "37" },
    landUse: [
      { category: "용도지역", name: opts.zone, code: "LT_C_UQ111", source: "VWorld", status: "verified" },
      ...(opts.districtPlan ? [{ category: "도시계획", name: "지구단위계획구역", code: "LT_C_UPISUQ161", source: "VWorld", status: "verified" as const }] : []),
    ],
    parcel: { area: opts.area, landCategory: "대", pnu: "1", source: "국가공간정보포털 VWorld 지적속성", approximate: false },
    planningStandards: null, districtPlan: Boolean(opts.districtPlan), mixedUseZones: false,
    parcels: [{ inputAddress: opts.address, location: null, parcel: null, landUse: [], errors: [] }],
    laws: [], ordinances: (opts.ordinances ?? []).map((name) => ({ name, localGovernment: null, promulgationDate: null, enforcementDate: "20260101", link: "https://www.law.go.kr/x", retrievalStatus: "full-text" as const, applicationStatus: "not-assessed" as const })),
    ordinanceArticleCandidates: opts.articles ?? [], ruleFindings: [], lhNotice: null,
    webSearch: { status: "not-configured", provider: null, searchedAt: "", results: [], errors: [] },
    missing: [], errors: [], unresolved: [],
  };
}
const site = (address: string, extra: Partial<SiteInput> = {}): SiteInput => ({ address, extraParcels: [], business: "lh-purchase", uses: ["apartment", "officetel"], supplies: ["youth"], ...extra });
const row = (rows: ReviewRow[], id: string) => rows.find((r) => r.id === id)!;
const promote = (rows: ReviewRow[], id: string): ReviewRow[] => rows.map((r) => (r.id === id ? { ...r, status: "user", edited: true } : r));

describe("조례 조문 수치 추출", () => {
  it("용도지역별 수치를 정확한 용도지역 이름 뒤에서만 읽는다", () => {
    const art = { sourceTitle: "의정부시 도시계획 조례", sourceUrl: "", topic: "용적률", article: "제46조 · 용도지역안에서의 용적률", excerpt: "제1종일반주거지역:200퍼센트 제2종일반주거지역:250퍼센트 제3종일반주거지역:300퍼센트", verified: false as const };
    expect(zoneRatio(art, "제2종일반주거지역")?.value).toBe(250);
    expect(zoneRatio(art, "제3종일반주거지역")?.value).toBe(300);
    const commercial = { ...art, excerpt: "일반상업지역 : 1천300퍼센트 이하 근린상업지역: 900퍼센트" };
    expect(zoneRatio(commercial, "일반상업지역")?.value).toBe(1300);
    expect(zoneRatio({ ...art, excerpt: "일반상업지역: 1천퍼센트 이하" }, "일반상업지역")?.value).toBe(1000);
    expect(zoneRatio(art, "준주거지역")).toBeNull();
  });
});

describe("사례 B — 서울 금천구 독산동 151-10 (준공업지역)", () => {
  const addr = "서울특별시 금천구 독산동 151-10";
  const rows = buildRows(site(addr), review({ address: addr, zone: "준공업지역", area: 1093.6 }));

  it("서울시 조례 근거로 건폐율 60%·용적률 250%를 확정하고 300%는 별도 후보로 둔다", () => {
    expect(row(rows, "plan.bcrfar").status).toBe("verified");
    expect(row(rows, "plan.bcrfar").params).toEqual({ bcr: 60, far: 250 });
    expect(row(rows, "plan.relax").status).toBe("candidate");
    const resolved = resolveParams(rows);
    expect(resolved.far?.value).toBe(250);
    expect(resolved.relaxedFar).toBeUndefined();
    expect(candidateParams(rows).relaxedFar?.value).toBe(300);
  });
  it("준공업지역 공장부지 공동주택 허용기준 행을 자동 추가한다", () => {
    expect(row(rows, "extra.factory").law).toContain("별표 17");
    expect(row(rows, "plan.use").params?.useApartment).toBe("conditional");
  });
  it("250% 기본안과 300% 완화안을 구분하고, 완화 근거 확정 전에는 완화안을 계산하지 않는다", () => {
    const params = resolveParams(rows);
    const base = runScenario({ params, scenario: defaultScenario("officetel", "b", { farMode: "base" }), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    const relaxed = runScenario({ params, candidates: candidateParams(rows), scenario: defaultScenario("officetel", "r", { farMode: "relaxed" }), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    const relaxedNoCandidate = runScenario({ params, scenario: defaultScenario("officetel", "r0", { farMode: "relaxed" }), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    expect(relaxedNoCandidate.missing.join(" ")).toContain("완화 용적률");
    expect(base.farApplied).toBe(250);
    expect(base.plannedFar).toBeLessThanOrEqual(250);
    expect(base.units).toBeGreaterThan(0);
    // 완화 근거가 후보 단계면 참고 계산하되 조건으로 표시
    expect(relaxed.farApplied).toBe(300);
    expect(relaxed.conditions.join(" ")).toContain("후보");
    const r400 = runScenario({ params, candidates: candidateParams(rows), scenario: defaultScenario("officetel", "r4", { farMode: "relaxed", relaxedFar: 400 }), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    expect(r400.farApplied).toBe(400);
    expect(r400.farLabel).toContain("추가공급");
    const confirmed = resolveParams(promote(rows, "plan.relax"));
    const relaxed2 = runScenario({ params: confirmed, scenario: defaultScenario("officetel", "r", { farMode: "relaxed" }), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    expect(relaxed2.farApplied).toBe(300);
    expect(relaxed2.legalMaxFloorArea).toBeCloseTo(1093.6 * 3, 1);
    expect(relaxed2.units).toBeGreaterThan(base.units);
  });
});

describe("사례 A — 청주시 오송읍 봉산리 992 (일반상업지역 · 오송바이오폴리스 C04)", () => {
  const addr = "충청북도 청주시 흥덕구 오송읍 봉산리 992";
  const r = review({ address: addr, zone: "일반상업지역", area: 2310, districtPlan: true, ordinances: ["청주시 주차장 조례"],
    articles: [{ sourceTitle: "청주시 도시계획 조례", sourceUrl: "https://law.go.kr", topic: "용적률", article: "제67조 · 용도지역 안에서의 용적률", excerpt: "일반상업지역: 1천퍼센트 이하", verified: false }] });

  it("획지번호 확인 전에는 구역 포함만으로 획지 기준·조례 일반값을 계산에 쓰지 않는다", () => {
    const rows = buildRows(site(addr), r);
    expect(row(rows, "plan.district").status).toBe("candidate");
    expect(row(rows, "plan.district").missing).toContain("획지번호");
    expect(row(rows, "plan.bcrfar").status).toBe("candidate");
    expect(resolveParams(rows).far).toBeUndefined();
    const res = runScenario({ params: resolveParams(rows), scenario: defaultScenario("apartment", "a"), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    expect(res.feasibility).toBe("insufficient");
  });
  it("C04 지정 시 허용·불허용도와 층수 제한을 적용하고 공동주택·오피스텔을 규모검토에서 제외한다", () => {
    const rows = buildRows(site(addr, { blockNo: "C04" }), r);
    const params = resolveParams(rows);
    expect(params.useApartment?.value).toBe("prohibited");
    expect(params.useOfficetel?.value).toBe("prohibited");
    expect(params.maxFloors?.value).toBe(15);
    expect(params.far?.value).toBe(1000);
    for (const use of ["apartment", "officetel", "urban"] as const) {
      const res = runScenario({ params, scenario: defaultScenario(use, use), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
      expect(res.feasibility).toBe("blocked");
      expect(res.units).toBe(0);
    }
    expect(resolveParams(buildRows(site(addr, { blockNo: "C08" }), r)).maxFloors?.value).toBe(10);
  });
  it("청주시 기계식 기준(30대 이상)은 조례 행으로, LH 인수 기준은 별도 행으로 둔다", () => {
    const rows = buildRows(site(addr, { blockNo: "C04" }), r);
    expect(row(rows, "park.mech.ord").params?.mechMinStalls).toBe(30);
    expect(row(rows, "park.mech.ord").status).toBe("verified");
    expect(row(rows, "park.mech.lh").id).toBe("park.mech.lh");
    expect(row(rows, "park.mech.lh").params).toBeUndefined();
  });
});

describe("의정부시 가능동 75-1 (사용자 법규검토표 양식)", () => {
  const addr = "경기도 의정부시 가능동 75-1";
  const rows = buildRows(site(addr), review({ address: addr, zone: "제2종일반주거지역", area: 1467 }));
  const params = resolveParams(rows);

  it("법규검토표의 구분 행이 납품 양식 순서와 일치한다", () => {
    const groups = rows.map((r) => r.group);
    const order = ["위치", "구역면적", "용도지역·지구", "건축행위 가능 여부", "건폐율 / 용적률", "공공임대 용적률 완화", "최고높이", "정북일조", "대지안의공지", "기계식주차", "주차"];
    const idx = order.map((g) => groups.indexOf(g));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(row(rows, "park.mech.ord").sub).toBe("조례");
    expect(row(rows, "park.mech.lh").sub).toBe("LH 기준");
    expect(row(rows, "site.area").content).toContain("1,467㎡");
  });
  it("공동주택 기계식 불가·20% 이하·20대 미만 불가를 계산에 반영한다", () => {
    expect(params.mechApartment?.value).toBe("prohibited");
    const apt = runScenario({ params, scenario: defaultScenario("apartment", "a", { parking: "mixed", mechanicalShare: 50 }), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    expect(apt.feasibility).toBe("blocked");
    const office = runScenario({ params, scenario: defaultScenario("officetel", "o", { parking: "mixed", mechanicalShare: 50 }), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    expect(office.parking.mechanicalCap === null || office.parking.mechanicalCap <= 20).toBe(true);
    expect(office.parking.mechanical === 0 || office.parking.mechanical >= 20).toBe(true);
  });
  it("공동주택 46㎡ 자주식 기본안 건축개요를 산정한다", () => {
    const apt = runScenario({ params, scenario: defaultScenario("apartment", "a"), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    expect(apt.farApplied).toBe(250);
    expect(apt.plannedFar).toBeLessThanOrEqual(250);
    expect(apt.plannedBcr).toBeLessThanOrEqual(60);
    expect(apt.parking.legal).toBe(apt.units);
    expect(apt.floorsBelow).toBeGreaterThanOrEqual(1);
    const summary = Object.fromEntries(summaryRows(apt));
    expect(summary["대지면적"]).toBe("1,467㎡");
    expect(summary["세대수"]).toBe(`${apt.units}세대`);
    expect(summary["계획주차대수"]).toContain("자주식");
  });
});

describe("행 상태와 계산 연동", () => {
  it("후보·근거누락 행의 수치는 계산에 쓰지 않고, 검토자가 확정하면 반영한다", () => {
    const rows: ReviewRow[] = [
      { id: "a", group: "x", section: "extra", content: "", law: "", note: "", status: "candidate", sources: [], origin: "auto", params: { far: 400 } },
      { id: "b", group: "y", section: "extra", content: "", law: "", note: "", status: "verified", sources: [], origin: "auto", params: { far: 250 } },
    ];
    expect(resolveParams(rows).far?.value).toBe(250);
    expect(resolveParams(promote(rows, "a")).far?.value).toBe(400);
  });
  it("재조회 시 검토자가 수정한 행은 유지한다", () => {
    const addr = "경기도 의정부시 가능동 75-1";
    const first = buildRows(site(addr), null);
    const edited = first.map((r) => (r.id === "plan.height" ? { ...r, content: "최고높이 40m", status: "user" as const, edited: true, params: { maxHeight: 40 } } : r));
    const merged = mergeRows(edited, buildRows(site(addr), review({ address: addr, zone: "제2종일반주거지역", area: 1467 })));
    expect(row(merged, "plan.height").content).toBe("최고높이 40m");
    expect(row(merged, "site.area").content).toContain("1,467");
  });
  it("0.3대 특례는 LH 사업·30㎡ 미만·청년형 역세권 입지가 모두 확인돼야 적용된다", () => {
    const addr = "서울특별시 금천구 독산동 151-10";
    const rows = promote(buildRows(site(addr), review({ address: addr, zone: "준공업지역", area: 1000 })), "park.lh03")
      .map((r) => (r.id === "park.officetel" ? { ...r, status: "user" as const, params: { parkingOfficetel: 0.6 } } : r));
    const params = resolveParams(rows);
    const scen = defaultScenario("officetel", "o", { apply03: true });
    const noTransit = runScenario({ params, scenario: scen, assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    expect(noTransit.parking.special03).toBeNull();
    expect(noTransit.conditions.join(" ")).toContain("500m");
    const ok = runScenario({ params, scenario: scen, assumptions: DEFAULT_ASSUMPTIONS, site: site(addr, { transitWithin500m: true }) });
    expect(ok.parking.special03).toBe(Math.ceil(ok.units * 0.3));
    expect(ok.parking.applied).toBe(ok.parking.special03);
    const big = runScenario({ params, scenario: { ...scen, types: [{ id: "t", name: "36", exclusive: 36, share: 100 }] }, assumptions: DEFAULT_ASSUMPTIONS, site: site(addr, { transitWithin500m: true }) });
    expect(big.parking.special03).toBeNull();
  });
  it("타입 구성비대로 세대수를 배분하고 합계를 유지한다", () => {
    const addr = "경기도 의정부시 가능동 75-1";
    const params = resolveParams(buildRows(site(addr), review({ address: addr, zone: "제2종일반주거지역", area: 1467 })));
    const res = runScenario({ params, scenario: defaultScenario("apartment", "m", { types: [{ id: "a", name: "36A", exclusive: 36, share: 60 }, { id: "b", name: "46A", exclusive: 46, share: 40 }] }), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    expect(res.types.reduce((s, t) => s + t.count, 0)).toBe(res.units);
    expect(Math.abs(res.types[0].count - res.units * 0.6)).toBeLessThanOrEqual(1);
  });
});

describe("저장·마이그레이션", () => {
  it("v1 프로젝트의 검토자 확인값은 '검토자 입력', 화면 입력값은 '후보'로 옮긴다", () => {
    const p = migrateLegacy({
      input: { projectName: "가능동", address: "경기도 의정부시 가능동 75-1", siteArea: 1467, baseFar: 250, buildingCoverageRatio: 60, businessMode: "purchase", lhSupplyType: "youth" },
      reviewedRules: [{ field: "baseFar", value: 250, sourceTitle: "의정부시 도시계획 조례", sourceUrl: "https://www.law.go.kr/x" }],
    })!;
    expect(p.name).toBe("가능동");
    expect(p.site.business).toBe("lh-purchase");
    expect(row(p.rows, "legacy.rule.baseFar").status).toBe("user");
    expect(row(p.rows, "legacy.inputs").status).toBe("candidate");
    expect(resolveParams(p.rows).far?.value).toBe(250);
    expect(resolveParams(p.rows).bcr).toBeUndefined();
  });
  it("기존 v1 키를 한 번만 이전하고 원본은 보존한다", () => {
    const mem = new Map<string, string>([["lh-plan-lab-project", JSON.stringify({ input: { address: "서울특별시 금천구 독산동 151-10" } })]]);
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
    expect(loadProjects(storage)).toHaveLength(1);
    expect(mem.get(MIGRATED_KEY)).toBeTruthy();
    expect(mem.has("lh-plan-lab-project")).toBe(true);
    expect(JSON.parse(mem.get(STORE_KEY)!)).toHaveLength(1);
    expect(loadProjects(storage)).toHaveLength(1);
  });
  it("조회 결과 저장 시 인용되지 않은 조문 전문은 제거한다", () => {
    const addr = "경기도 의정부시 가능동 75-1";
    const r = review({ address: addr, zone: "제2종일반주거지역", area: 1467, articles: [
      { sourceTitle: "의정부시 도시계획 조례", sourceUrl: "", topic: "용적률", article: "제46조 · 용도지역안에서의 용적률", excerpt: "제2종일반주거지역:250퍼센트", fullText: "제2종일반주거지역:250퍼센트 이하", verified: false },
      { sourceTitle: "의정부시 도시계획 조례", sourceUrl: "", topic: "완화", article: "제99조 · 기타", excerpt: "무관", fullText: "무관한 긴 조문", verified: false },
    ] });
    const p = applyReview(newProject({ address: addr }), r);
    const cands = p.review!.ordinanceArticleCandidates!;
    expect(cands.find((a) => a.article.startsWith("제46조"))?.fullText).toBeTruthy();
    expect(cands.find((a) => a.article.startsWith("제99조"))?.fullText).toBeUndefined();
  });
});

describe("출력 서식", () => {
  it("내용 셀의 수치를 강조 구간으로 분리한다", () => {
    const runs = emphasizeNumbers("건폐율 60% 이하\n주차대수의 20% 이하, 기계식 20대 미만 설치 불가");
    expect(runs.filter((r) => r.emphasis).map((r) => r.text)).toEqual(["60%", "20%", "20대"]);
  });
  it("근거 발췌의 형광펜 구간을 공백 차이와 무관하게 찾는다", () => {
    const runs = highlightRuns("제2종일반주거지역 : 250 퍼센트 이하", ["250퍼센트"]);
    expect(runs.find((r) => r.emphasis)?.text).toBe("250 퍼센트");
  });
});

describe("개통 예정역 (신독산역)", () => {
  const addr = "서울특별시 금천구 독산동 151-10";
  const planned = [{ id: "sinansan-sindoksan", name: "신독산역", line: "신안산선", status: "공사 중", distance: 380, verdict: "within" as const,
    anchorAddress: "서울특별시 금천구 독산동 1030-1", anchorBasis: "특별계획구역", openingSummary: "2027년 개통 예정(서울시 발표)", openingYear: 2027,
    timeline: [{ label: "실시계획", value: "공사기간 2019~2026년", source: "국토교통부 고시 제2026-410호", page: 3, official: true }] }];
  const base = review({ address: addr, zone: "준공업지역", area: 900 });
  const r = { ...base, transit: { station: null, university: null, verdict: "outside" as const, basis: "독산역 역사 중심까지 직선 908m", checkedAt: "", errors: [], planned } };
  it("예정역 제외 시 현행 역 기준으로 불가, 예정역은 참고로 표기", () => {
    const rows = buildRows(site(addr, { countPlannedStations: false }), r);
    expect(row(rows, "park.lh03").note).toContain("불가(청년형)");
    expect(row(rows, "park.lh03").note).toContain("신독산역");
    expect(row(rows, "park.lh03").sources.some((s) => s.title.includes("2026-410"))).toBe(true);
  });
  it("기본(개통 예정역 포함)이면 예정역 거리로 조건부 충족", () => {
    const rows = buildRows(site(addr), r);
    expect(row(rows, "park.lh03").note).toContain("조건부 충족");
    expect(row(rows, "park.lh03").note).toContain("LH 지역본부 확인");
  });
});

describe("역세권 경계 50m = 검토요망", () => {
  const addr = "서울특별시 금천구 독산동 151-10";
  const base = review({ address: addr, zone: "준공업지역", area: 900 });
  const r = { ...base, transit: { station: { name: "독산역", distance: 530, kind: "station" as const }, university: null, verdict: "outside" as const, basis: "독산역 역사 중심까지 직선 530m", checkedAt: "", errors: [] } };
  it("530m는 경계지만 청년형 0.3대는 미적용(고령자형 가능)", () => {
    const rows = buildRows(site(addr), r);
    expect(row(rows, "park.lh03").note).toMatch(/500m 초과/);
    expect(row(rows, "park.lh03").params?.transitReview).toBe("review");
  });
  it("560m는 미충족", () => {
    const r2 = { ...r, transit: { ...r.transit, station: { ...r.transit.station, distance: 560 } } };
    expect(row(buildRows(site(addr), r2), "park.lh03").note).toContain("불가(청년형)");
  });
});

describe("최신 결정고시 자동 적용 (planDecision)", () => {
  it("지번의 가구·획지와 최근 건축물 결정이 있으면 지구단위계획·건폐율/용적률 행을 확정한다", () => {
    const addr = "경기도 가상시 가상구 가상동 101";
    const r = review({ address: addr, zone: "일반상업지역", area: 900, districtPlan: true });
    const gosi = (no: string, date: string) => ({ seq: "1", gosiNo: no, title: "[변경] 가상단지 지구단위계획 결정", date, url: "https://www.eum.go.kr/web/gs/gv/gvGosiDet.jsp?seq=1" });
    r.planDecision = {
      checkedAt: "2026-11-19", place: "가상동", lot: "101", keywords: ["가상"], status: "resolved",
      parcel: { label: "상업2", block: "3", lot: "1", area: 900, line: "3 900.0 1 가상동 101 900.0", gosi: gosi("가상시 고시 제2025-10호", "2025-03-01") },
      rule: { label: "상업2", use: "C1", useText: null, bcr: 70, far: 600, height: "-", setback: "건축한계선 : 2m", lines: ["상업 2", "용도 C1", "건폐율 70% 이하", "용적률 600% 이하"], gosi: gosi("가상시 고시 제2020-5호", "2020-05-01") },
      checked: [],
    };
    const rows = buildRows(site(addr), r);
    expect(row(rows, "plan.district").status).toBe("verified");
    expect(row(rows, "plan.district").content).toContain("상업2 가구 3");
    expect(row(rows, "plan.bcrfar").status).toBe("verified");
    expect(resolveParams(rows).far?.value).toBe(600);
    expect(resolveParams(rows).bcr?.value).toBe(70);
    expect(row(rows, "plan.height").content).toContain("최고높이 지정 없음");
  });
});

describe("결정조서 원문을 표 칸에 통째로 붙이지 않는다", () => {
  it("허용용도 나열 원문 → 가능/불가 한 줄 + 시설군 이름, 건축선은 해당 획지 것만", () => {
    const addr = "경기도 수원시 팔달구 고등동 336-2";
    const r = review({ address: addr, zone: "준주거지역", area: 1079.2, districtPlan: true });
    const gosi = { seq: "1", gosiNo: "경기도 수원시 고시 제2025-371호", title: "수원 도시관리계획(수원고등 주거환경개선사업 지구단위계획) 결정", date: "2025-09-04", url: "https://www.eum.go.kr/web/gs/gv/gvGosiDet.jsp?seq=1" };
    const useText = "용도 ∙허용용도 (i) - 제3호 제1종 근린생활시설 (안마원 제외) - 제4호 제2종 근린생활시설 (옥외철탑이 설치된 골프연습장, 단란주점, 안마시술소 제외) - 제5호 문화 및 집회시설 - 제9호 의료시설 중 병원 (격리병원 제외) - 제14호 업무시설 - 제15호 숙박시설 (생활숙박시설 제외) - 제21호 동물 및 식물 관련 시설 중 마목부터 아목의 식물과 관련된 시설에 한함 ∙불허용도 - 허용용도 외의 용도";
    r.planDecision = {
      checkedAt: "2026-12-03", place: "고등동", lot: "336-2", keywords: ["고등"], status: "resolved",
      parcel: { label: "C-4-3", block: null, lot: "C-4-3", area: 1079.2, line: "C-4-3 고등동 336-2대 1,079.2", gosi },
      rule: { label: "C-4-3", use: null, useText, bcr: 70, far: 500, height: "∙비행안전 6구역 높이제한 이내",
        setback: "∙건축한계선 - 3m (공공공지에 면한 부분, C-3-1만 해당) ∙건축지정선 - 3m (팔달로 전면 공공공지로부터 후퇴, C-3-1 제외)) ※ 팔달로에 접하는 건축물 전면부 외벽면은 당해 필지의 건축선 길이의 3분의 2이상을 건축지정선에 접하여야 함",
        lines: [], gosi },
      checked: [],
    };
    const rows = buildRows(site(addr), r);
    const use = row(rows, "plan.use").content;
    expect(use.split("\n")[0]).toContain("공동주택·도시형생활주택: 불가 · 오피스텔: 가능");
    expect(use).toContain("업무시설");
    expect(use).not.toContain("안마원");
    expect(row(rows, "plan.height").content).not.toContain("건축한계선");
    expect(row(rows, "plan.lines").content).toContain("건축지정선 3m");
    expect(row(rows, "plan.lines").content).not.toContain("건축한계선");
    for (const id of ["plan.use", "plan.height", "plan.lines", "plan.bcrfar", "plan.district"]) for (const l of row(rows, id).content.split("\n")) expect(l.length, `${id}: ${l.slice(0, 40)}`).toBeLessThanOrEqual(140);
  });
});

describe("서울 자치구 대상지의 도시계획 조례", () => {
  it("용도지역 건축제한 근거는 구 조례(위원회 운영)가 아니라 서울특별시 도시계획 조례", () => {
    const addr = "서울특별시 강동구 성내동 9999";
    const r = review({ address: addr, zone: "일반상업지역", area: 500, ordinances: ["서울특별시 강동구 도시계획 조례", "서울특별시 도시계획 조례"] });
    const use = row(buildRows(site(addr), r), "plan.use");
    expect(use.law).toContain("서울특별시 도시계획 조례");
    expect(use.law).not.toContain("강동구 도시계획 조례");
  });
});

describe("서울 일반상업지역 주거복합 (별표 16)", () => {
  const addr = "서울특별시 강동구 성내동 9999";
  const r = review({ address: addr, zone: "일반상업지역", area: 940, ordinances: ["서울특별시 도시계획 조례"] });
  it("공동주택 단독 불가·주거복합 가능을 분명히 쓰고, 주거 400%/임대 600%·비주거 10%를 규모검토에 넘긴다", () => {
    const rows = buildRows(site(addr), r);
    expect(row(rows, "plan.use").content).toContain("공동주택·도시형생활주택만으로 짓는 건물: 불가");
    expect(row(rows, "plan.use").content).toContain("주거복합");
    const params = resolveParams(rows);
    expect(params.residentialFarCap?.value).toBe(400);
    expect(params.residentialFarCapRelaxed?.value).toBe(600);
    expect(params.nonResidentialMinRatio?.value).toBe(10);
    expect(row(rows, "plan.relax").content).toContain("600%");
  });
  it("공동주택 시나리오는 주거 400% 기준으로 산정되고 비주거 면적이 계산식에 나온다", () => {
    const rows = buildRows(site(addr), r);
    const params = { ...resolveParams(rows), far: { value: 800, label: "", rowId: "x", status: "verified" }, bcr: { value: 60, label: "", rowId: "x", status: "verified" } } as ReturnType<typeof resolveParams>;
    const res = runScenario({ params, scenario: defaultScenario("apartment", "a"), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    expect(res.farApplied).toBe(400);
    expect(res.farLabel).toContain("주거복합");
    expect(res.formulas.join(" ")).toContain("비주거 연면적");
  });
});

describe("서울 주거지역 임대주택 용적률 완화 (제51조)", () => {
  it("제2종일반주거 200% → 240/230/220%", () => {
    const addr = "서울특별시 강동구 천호동 100";
    const rows = buildRows(site(addr), review({ address: addr, zone: "제2종일반주거지역", area: 500 }));
    const opts = resolveParams(rows).relaxedFarOptions?.value as Array<{ far: number }>;
    expect(opts.map((o) => o.far)).toEqual([240, 230, 220]);
  });
});

describe("해당하는 것만 간결하게", () => {
  const addr = "서울특별시 강동구 성내동 9999";
  const annexText = "[별표 4] 대지의 공지기준 1. 건축선으로부터 건축물까지 띄어야 하는 거리 대상 건축물 가. 해당 용도로 쓰는 바닥면적의 합계가 500제곱미터 이상인 공장 • 준공업지역 : 1미터 이상 마. 공동주택 • 아파트 : 3미터 이상 단,도시형생활주택(아파트형)은 2미터 이상 • 연립주택 : 2미터 이상 • 다세대주택 : 1미터 이상 2. 인접대지경계선으로부터 건축물까지 띄어야 하는 거리 가. 전용주거지역에 건축하는 건축물 (공동주택 제외) • 1미터 이상 라. 공동주택 다만, 상업지역에 건축하는 공동주택으로서 스프링클러나 그 밖에 이와 비슷한 자동식 소화설비를 설치한 공동주택은 제외한다. • 아파트 : 3미터 이상 단, 도시형생활주택(아파트형)은 2미터 이상 • 연립주택 : 1.5미터 이상 • 다세대주택 : 1미터 이상";
  it("일반상업지역: 채광·인동거리 해당 없음, 대지안의공지는 공동주택·오피스텔만 굵게", () => {
    const r = review({ address: addr, zone: "일반상업지역", area: 940, ordinances: ["서울특별시 건축 조례"] });
    r.collected = [{ topic: "조례 별표", rowId: "bld.setback", title: "서울특별시 건축 조례", url: "https://law.go.kr", effectiveDate: null, article: "별표 4 · 대지의 공지기준", text: annexText, kind: "ordinance" }] as SiteReviewResult["collected"];
    const rows = buildRows(site(addr), r);
    expect(row(rows, "bld.spacing").content).toContain("해당 없음");
    const sb = row(rows, "bld.setback").content;
    expect(sb).toContain("**공동주택** 아파트 : 3m");
    expect(sb).toContain("스프링클러 등 설치 시 적용 제외");
    expect(sb).toContain("**오피스텔(업무시설)**");
    expect(sb).not.toContain("공장");
  });
});

import { prettyArticle } from "../lib/report/format";
describe("조문번호 표기", () => {
  it("자치법규 조문 코드를 제n조의m으로", () => {
    expect(prettyArticle("청주시 도시계획 조례 제006702,006702조 · 경제자유구역")).toBe("청주시 도시계획 조례 제67조의2 · 경제자유구역");
    expect(prettyArticle("서울특별시 도시계획 조례 제005100,005100조")).toBe("서울특별시 도시계획 조례 제51조");
    expect(prettyArticle("건축법 제61조제2항")).toBe("건축법 제61조제2항");
  });
});

describe("상위계획 미반영이면 규모검토 보류", () => {
  it("재정비촉진지구 포함 + 계획 미반영 → plan.override 미반영 · 시나리오 '보류'", () => {
    const addr = "서울특별시 강동구 성내동 9999";
    const r = review({ address: addr, zone: "일반상업지역", area: 940, ordinances: ["서울특별시 도시계획 조례"] });
    r.siteFacts = { designations: [{ name: "재정비촉진지구", conflict: "포함", code: null }], roads: [], buildings: [], permits: [], land: null } as unknown as SiteReviewResult["siteFacts"];
    const rows = buildRows(site(addr), r);
    expect(row(rows, "plan.override").content).toContain("미반영: 재정비촉진계획");
    const params = { ...resolveParams(rows), far: { value: 800, label: "", rowId: "x", status: "verified" }, bcr: { value: 60, label: "", rowId: "x", status: "verified" } } as ReturnType<typeof resolveParams>;
    const res = runScenario({ params, scenario: defaultScenario("officetel", "o"), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    expect(res.feasibility).toBe("hold");
    expect(res.units).toBeGreaterThan(0);
  });

  it("천호동 416-3: 천호·성내 결정조서 반영 → 반영 완료 · 120m·800% 적용", () => {
    const addr = "서울특별시 강동구 천호동 416-3";
    const r = review({ address: addr, zone: "일반상업지역", area: 913, ordinances: ["서울특별시 도시계획 조례"] });
    r.siteFacts = { designations: [{ name: "재정비촉진지구", conflict: "포함", code: null }], roads: [], buildings: [], permits: [], land: null } as unknown as SiteReviewResult["siteFacts"];
    const rows = buildRows(site(addr), r);
    const ov = row(rows, "plan.override");
    expect(ov.content).toContain("반영 완료");
    expect(ov.content).toContain("재정비촉진계획");
    expect(ov.content).not.toContain("미반영");
    expect(ov.params?.planOverride).toBeUndefined();
    const p = resolveParams(rows);
    expect(p.far?.value).toBe(800);
    expect(p.maxHeight?.value).toBe(120);
  });

  it("천호동 416-3: 대공방어(지상 138m)·비행안전(147.8m)보다 계획 120m가 낮아 120m 적용", () => {
    const addr = "서울특별시 강동구 천호동 416-3";
    const r = review({ address: addr, zone: "일반상업지역", area: 913, ordinances: ["서울특별시 도시계획 조례"] });
    r.siteFacts = { designations: [{ name: "재정비촉진지구", conflict: "포함", code: null }, { name: "대공방어협조구역", conflict: "포함", code: null }, { name: "비행안전제3구역(전술)", conflict: "포함", code: null }], roads: [], buildings: [], permits: [], land: null } as unknown as SiteReviewResult["siteFacts"];
    r.location = { address: addr, parcelAddress: addr, x: "127.1259", y: "37.5395" };
    r.ground = { elevation: 25, source: "DEM", url: "https://open-meteo.com" };
    r.eumDesignationText = "대공방어협조구역(위탁고도:해발163m(지반+건축+옥탑 등)), 비행안전제3구역(전술)(2025-09-29)";
    const rows = buildRows(site(addr), r);
    const h = row(rows, "plan.height");
    expect(h.content).toContain("지상 138m");
    expect(h.content).toContain("지상 147.8m");
    expect(h.content).toContain("최고높이: 지상 120m 이하");
    expect(h.status).toBe("verified");
    expect(resolveParams(rows).maxHeight?.value).toBe(120);
  });

  it("주거복합 비주거 부설주차: 서울 조례 134㎡당 1대를 주차·지하층에 합산", () => {
    const addr = "서울특별시 강동구 천호동 416-3";
    const r = review({ address: addr, zone: "일반상업지역", area: 913, ordinances: ["서울특별시 도시계획 조례"] });
    r.collected = [...(r.collected ?? []), { rowId: "park.ordinance", title: "서울특별시 주차장 설치 및 관리 조례", article: "별표 2 · 부설주차장의 설치대상 시설물 종류 및 설치기준", url: "https://law.go.kr", text: "2-1.업무시설 일반업무시설 : 시설면적 100㎡당 1대 3.제1종근린생활시설 (제3호 바목 및 사목을 제외한다), 제2종 근린생활시설, 숙박시설 시설면적 134㎡당 1대" }] as unknown as SiteReviewResult["collected"];
    const rows = buildRows(site(addr), r);
    expect(row(rows, "park.nonres").params?.parkingNonResSqm).toBe(134);
    const params = { ...resolveParams(rows), parkingApartment: { value: 1, label: "", rowId: "x", status: "verified" } } as ReturnType<typeof resolveParams>;
    const res = runScenario({ params, scenario: defaultScenario("apartment", "a"), assumptions: DEFAULT_ASSUMPTIONS, site: site(addr) });
    expect(res.parking.nonResidential).toBeGreaterThan(0);
  });

  it("계획 높이가 없으면 군사 고도제한이 최고높이가 된다", () => {
    const addr = "서울특별시 강동구 성내동 9999";
    const r = review({ address: addr, zone: "일반상업지역", area: 900, ordinances: ["서울특별시 도시계획 조례"] });
    r.siteFacts = { designations: [{ name: "대공방어협조구역", conflict: "포함", code: null }], roads: [], buildings: [], permits: [], land: null } as unknown as SiteReviewResult["siteFacts"];
    r.ground = { elevation: 30, source: "DEM", url: "https://open-meteo.com" };
    r.eumDesignationText = "대공방어협조구역(위탁고도:해발100m(지반+건축+옥탑 등))";
    const rows = buildRows(site(addr), r);
    expect(row(rows, "plan.height").content).toContain("고도제한: 지상 70m 이하");
    expect(row(rows, "plan.height").params?.maxHeight).toBe(70);
  });
});

describe("조례 개정 추적", () => {
  it("라이브러리 검증 이후 조례가 개정되면 검증값을 재대조 대상으로 내린다", () => {
    const addr = "서울특별시 강동구 성내동 9999";
    const r = review({ address: addr, zone: "일반상업지역", area: 900, ordinances: ["서울특별시 도시계획 조례"] });
    r.ordinances[0].enforcementDate = "20270101";
    const use = row(buildRows(site(addr), r), "plan.use");
    expect(use.status).toBe("candidate");
    expect(use.note).toContain("개정됨");
    r.ordinances[0].enforcementDate = "20260713";
    expect(row(buildRows(site(addr), r), "plan.use").status).toBe("verified");
  });
});

describe("서울 지구단위계획 자동 (서울도시공간포털)", () => {
  it("라이브러리에 없는 필지도 포털 획지 결정내용으로 용적률·높이·용도를 확정하고 보류를 푼다", async () => {
    const { CHEONHO_LOT } = await import("./fixtures/seoul-lot");
    const addr = "서울특별시 강동구 성내동 9999";
    const r = review({ address: addr, zone: "일반상업지역", area: 900, districtPlan: true, ordinances: ["서울특별시 도시계획 조례"] });
    r.siteFacts = { designations: [{ name: "재정비촉진지구", conflict: "포함", code: null }, { name: "지구단위계획구역", conflict: "포함", code: null }], roads: [], buildings: [], permits: [], land: null } as unknown as SiteReviewResult["siteFacts"];
    r.seoulDistrictPlan = CHEONHO_LOT;
    const rows = buildRows(site(addr), r);
    const p = resolveParams(rows);
    expect(p.far?.value).toBe(800);
    expect(p.maxHeight?.value).toBe(120);
    expect(p.residentialFarCap?.value).toBe(400);
    expect(row(rows, "plan.override").content).not.toContain("미반영");
  });
});

describe("서울 지구단위 + 조례 용도제한 병합", () => {
  it("지구단위 불허용도에 공동주택이 없어도 일반상업 조례(공동주택 단독 금지)는 유지", async () => {
    const { CHEONHO_LOT } = await import("./fixtures/seoul-lot");
    const addr = "서울특별시 동대문구 장안동 9999";
    const r = review({ address: addr, zone: "일반상업지역", area: 1500, districtPlan: true, ordinances: ["서울특별시 도시계획 조례"] });
    r.siteFacts = { designations: [{ name: "지구단위계획구역", conflict: "포함", code: null }], roads: [], buildings: [], permits: [], land: null } as unknown as SiteReviewResult["siteFacts"];
    r.seoulDistrictPlan = { ...CHEONHO_LOT, nonuseText: "○건축법시행령별표1제16호의위락시설\n○건축법시행령별표1제17호의공장", stanFar: "500% 이하", permitFar: "550% 이하", top: "60m이하" };
    const rows = buildRows(site(addr), r);
    const use = row(rows, "plan.use");
    expect(use.params?.useApartment).toBe("conditional");
    expect(use.content).toContain("공동주택: 조건부");
    expect(resolveParams(rows).maxHeight?.value).toBe(60);
  });
});


describe("배포 후 저장 프로젝트 자동 행 갱신", () => {
  it("규칙 버전이 다르면 자동 행만 새로 만들고 수정 행은 유지", async () => {
    const { refreshAutoRows, ROWS_VERSION } = await import("../lib/project/store");
    const addr = "서울특별시 금천구 독산동 151-10";
    const rv = review({ address: addr, zone: "준공업지역", area: 1093.6 });
    const fresh = buildRows(site(addr), rv);
    const stale = fresh.map((r) => r.id === "plan.height" ? { ...r, content: "옛 문구" } : r.id === "plan.bcrfar" ? { ...r, content: "검토자 수정", edited: true } : r);
    const p = { schema: 2, id: "p", name: "x", createdAt: "", updatedAt: "u0", site: site(addr), review: rv, rows: stale, scenarios: [], selectedScenarioId: "", assumptions: {} as never, documents: [], legalDone: false, massingDone: false } as unknown as Parameters<typeof refreshAutoRows>[0];
    const out = refreshAutoRows(p);
    expect(out.rowsVersion).toBe(ROWS_VERSION);
    expect(row(out.rows, "plan.height").content).not.toBe("옛 문구");
    expect(row(out.rows, "plan.bcrfar").content).toBe("검토자 수정");
    expect(out.updatedAt).toBe("u0");
    expect(refreshAutoRows(out)).toBe(out);
  });
});
