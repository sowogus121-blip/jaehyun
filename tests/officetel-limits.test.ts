import { describe, expect, it } from "vitest";
import { officetelAnnexLimits, roadSideMinWidth } from "../lib/review/officetel-limits";
import { DEFAULT_ASSUMPTIONS, defaultScenario, runScenario } from "../lib/massing/engine";
import type { SiteInput } from "../lib/review/types";
import type { ResolvedParams } from "../lib/review/params";

// 서울특별시 도시계획 조례 [별표 6] 제3종일반주거지역 안에서 건축할 수 있는 건축물 (2026.1.5. 개정) 제7~9호
const ANNEX6 = `7. 「건축법 시행령」 별표 1 제13호의 운동시설(너비 12미터 미만인 도로에 접한 대지에 건축하는 경우에는 해당 용도에 쓰이는 바닥면적의 합계가 3천제곱미터 미만인 것에 한정한다)
8. 「건축법 시행령」 별표 1 제14호의 업무시설(오피스텔의 경우 너비 20미터 이상 도로에 접한 대지에 건축하는것에 한정한다. 다만, 구청장은 시장과의 협의 및 구도시계획위원회 심의를 거쳐 주변의 교통ㆍ경관 등에 미칠 영향이 없다고 인정하여 지정ㆍ공고한 구역의 경우 너비 12미터까지 완화할수 있다.)로서 해당 용도에 쓰이는 바닥면적의 합계가 3천제곱미터 미만인 것
9. 「건축법 시행령」 별표 1 제17호의 공장(너비 8미터 이상인 도로에 접한 대지에 건축하는 것에 한정한다)`;

describe("조례 별표 오피스텔 조건 판독", () => {
  it("서울 별표 6 제8호: 20m 도로 · 12m 완화 · 3,000㎡ 미만", () => {
    const l = officetelAnnexLimits(ANNEX6)!;
    expect(l.minRoad).toBe(20);
    expect(l.relaxRoad).toBe(12);
    expect(l.maxFloorArea).toBe(3000);
    expect(l.exclusive).toBe(true);
    expect(l.item.startsWith("8.")).toBe(true);
    expect(l.item).not.toContain("공장");
  });
  it("오피스텔 언급 없으면 null", () => {
    expect(officetelAnnexLimits("1. 공동주택")).toBeNull();
  });
  it("도로접면 → 최소 폭", () => {
    expect(roadSideMinWidth("광대로한면")).toBe(25);
    expect(roadSideMinWidth("중로각지")).toBe(12);
    expect(roadSideMinWidth("세로(가)")).toBe(0);
  });
});

describe("규모검토: 오피스텔 바닥면적 한도", () => {
  const site: SiteInput = { address: "서울특별시 강동구 길동 348-2", extraParcels: [], business: "lh-purchase", uses: ["officetel"], supplies: ["youth"] };
  const v = (value: unknown) => ({ value, status: "verified" as const });
  const params = {
    siteArea: v(1134.8), bcr: v(50), far: v(250), relaxedFar: v(300), useOfficetel: v("conditional"),
    officetelMaxFloorArea: v(3000), parkingOfficetel: v(0.5),
  } as unknown as ResolvedParams;
  it("300%면 오피스텔은 3,000㎡ 미만으로 묶이고 나머지는 다른 용도 조건", () => {
    const r = runScenario({ params, scenario: defaultScenario("officetel", "r", { farMode: "relaxed", relaxedFar: 300 }), assumptions: DEFAULT_ASSUMPTIONS, site });
    expect(r.aboveGroundArea).toBeLessThan(3000);
    expect(r.conditions.join(" ")).toContain("근생 포함 시 건물 전체 매입제외");
    expect(r.checks.find((c) => c.label === "오피스텔 바닥면적")?.ok).toBe(true);
  });
  it("250%(2,837㎡)면 한도 안", () => {
    const r = runScenario({ params, scenario: defaultScenario("officetel", "b", { farMode: "base" }), assumptions: DEFAULT_ASSUMPTIONS, site });
    expect(r.conditions.join(" ")).not.toContain("다른 용도로 채워야");
    expect(r.aboveGroundArea).toBeLessThanOrEqual(1134.8 * 2.5);
  });
});

import { extractLhMechRule } from "../lib/review/parking-rules";
describe("LH 기계식 공동주택 제외 (서울 7차 정정공고 문구 조각)", () => {
  it("'주거용오피스텔․도시형생활주택 외 타 주택유형 … 자주식' → 공동주택 기계식 불가", () => {
    const r = extractLhMechRule([
      "⑤ 기계식 주차 설치 허용기준 ㅇ (대상요건) (1) 서울·인천·경기도 역세권(GTX역 포함 도시철도역 (개통 예정 역 포함, 이하 동일) 출구로부터 직선거리 500m 내),",
      "* 착공된 구간에 해당 역이 반영된 경우 착공된 것으로 인정 ㅇ 기계식 주차 비율 * 150세대 이상 : 총 주차대수의 50% 이하로 계획 ** 150세대 미만 : 총 주차대수의 50% 이하로 계획하되,",
      "※ 단, 기계식 주차대수 비율이 상기 기준을 일부 초과하는 경우 건축계획과 주차대수의 적정성을 고려하여 심의에서 수용여부 결정 가. 주거용오피스텔․도시형생활주택 외 타 주택유형이 혼합된 경우, 타 주택유형에 따라 발생하는 주차는 자주식으로 계획.",
    ])!;
    expect(r.apartmentExcluded).toBe(true);
    expect(r.maxPercent).toBe(50);
  });
});

import { parsePlanTextRules } from "../lib/server/seoul-upis";
describe("지구단위계획 결정고시 시행지침 완화 규칙 판독 (길동역 외 2개 역세권, 서고 제2026-126호)", () => {
  const text = `- 도시계획조례 제51조제2항제9호에 따라 용적률 완화조건 준수 시 : +50%p이내(한시적 완화 : ‘28.5.18까지)
  □ 임대의무기간 임대주택 도입 용적률 완화 ● 당해 지구단위계획 상 용적률 결정에도 불구하고 주거지역에서 임대주택 건설 시 「서울특별시 도시계획 조례」제51조 제1항 제1호에 따라 아래 기준을 적용하여 임대주택 을 추가 건설할 수 있다.
  - 임대주택 : 허용용적률 + 조례용적률 X 0.2 이내 (※ 민간임대주택의 경우 임대의
  임대의무기간 20년 이상 20%
  임대의무기간 10년 이상 15%
  임대의무기간 5년 이상 10%`;
  it("임대 20/15/10% · 한시 +50%p · 2028-05-18", () => {
    const r = parsePlanTextRules(text);
    expect(r.rentRates).toEqual([{ years: 20, pct: 20 }, { years: 10, pct: 15 }, { years: 5, pct: 10 }]);
    expect(r.tempPlus).toBe(50);
    expect(r.tempUntil).toBe("2028-05-18");
  });
});
