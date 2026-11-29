import { describe, it, expect } from "vitest";
import { seoulPlanRows, useVerdictsFromNonuse } from "../lib/review/seoul-plan-rows";

import { CHEONHO_LOT } from "./fixtures/seoul-lot";

describe("서울도시공간포털 지구단위계획 획지 → 법규검토표", () => {
  it("불허용도 원문으로 용도 판정", () => {
    expect(useVerdictsFromNonuse(CHEONHO_LOT.nonuseText)).toMatchObject({ apartment: "conditional", urban: "conditional", officetel: "allowed" });
    expect(useVerdictsFromNonuse("- 「건축법 시행령」 별표1 제2호의 공동주택\n- 「건축법 시행령」 별표1 제14호의 업무시설")).toMatchObject({ apartment: "prohibited", urban: "prohibited", officetel: "prohibited" });
    expect(useVerdictsFromNonuse("&lt;전층&gt;\n- 단독주택 및 공동주택(단, 주거복합 제외)")).toMatchObject({ apartment: "conditional", urban: "conditional", officetel: "allowed" });
    expect(useVerdictsFromNonuse("<1층>\n- 공동주택")).toMatchObject({ apartment: "conditional" });
  });
  it("밀도·높이 수치", () => {
    const rows = seoulPlanRows(CHEONHO_LOT, { renewal: true });
    const get = (id: string) => rows.find((r) => r.id === id)!;
    expect(get("plan.bcrfar").params).toMatchObject({ bcr: 60, far: 800, relaxedFar: 880 });
    expect(get("plan.height").params).toMatchObject({ maxHeight: 120 });
    expect(get("plan.district").content).toContain("3,000㎡");
    expect(get("zone.renewal-promotion").status).toBe("verified");
  });
});

import { matchSeoulBulkGosi, zoneMatches } from "../lib/review/seoul-bulk-gosi";
import { lengthAlongBoundary } from "../lib/server/seoul-upis";

describe("서울 지구단위 일괄고시 · 건축한계선", () => {
  it("구역명 정규화 일치", () => {
    expect(zoneMatches("장안평 일대", "장안평일대 지구단위계획구역")).toBe(true);
    expect(zoneMatches("논현", "논현지구")).toBe(true);
    expect(zoneMatches("대치", "대치택지개발지구")).toBe(false);
  });
  it("장안평일대 일반상업: 용적률체계 개편(474)·비주거(248) 해당, 임대완화(640)는 주거지역만", () => {
    const hits = matchSeoulBulkGosi("장안평일대 지구단위계획구역", "일반상업지역");
    const by = (no: string) => hits.find((h) => h.gosi.no === no);
    expect(by("2025-474")?.applies).toBe(true);
    expect(by("2025-248")?.applies).toBe(true);
    expect(by("2025-640")?.applies).toBe(false);
    expect(by("2026-487")?.applies).toBe(false);
    expect(by("2026-486")).toBeUndefined();
  });
  it("2026-486 대상 구역은 고시 전 획지 도형의 공동주택 불허를 삭제", () => {
    const lot = { ...CHEONHO_LOT, zoneName: "구의사거리 지구단위계획구역", restrictDate: "2025-10-31", nonuseText: "- 「건축법 시행령」 별표1 제2호의 공동주택\n- 위락시설" };
    const rows = seoulPlanRows(lot, { renewal: false, zone: "준주거지역" });
    const use = rows.find((r) => r.id === "plan.use")!;
    expect(use.params?.useApartment).toBe("allowed");
    expect(use.content).toContain("2026-486");
    expect(rows.find((r) => r.id === "plan.gosi-bulk")?.content).toContain("2026-486");
  });
  it("건축한계선 → 건축 가능 면적 행", () => {
    const ring = [[0, 0], [50, 0], [50, 30], [0, 30], [0, 0]];
    expect(Math.round(lengthAlongBoundary([[[0, 0.5], [50, 0.5]]], ring))).toBe(50);
    expect(Math.round(lengthAlongBoundary([[[5, 15], [45, 15]]], ring))).toBe(0);
    const lot = { ...CHEONHO_LOT, lines: { siteArea: 1500, perimeter: 160, lines: [{ kind: "건축한계선" as const, distance: 3, length: 50 }], noVehicleLength: 30, setbackLoss: 150 } };
    const row = seoulPlanRows(lot, { renewal: false }).find((r) => r.id === "plan.lines")!;
    expect(row.params).toMatchObject({ setbackLoss: 150 });
    expect(row.content).toContain("차량출입불허구간");
  });
});

describe("구역 시행지침 보강", () => {
  it("장안평일대 일반상업: 높이·차량출입·생태면적률 조항 추가", () => {
    const lot = { ...CHEONHO_LOT, zoneName: "장안평일대 지구단위계획구역", top: "60m이하" };
    const rows = seoulPlanRows(lot, { renewal: false, zone: "일반상업지역" });
    expect(rows.find((r) => r.id === "plan.height")?.content).toContain("간선이면부 40m");
    expect(rows.find((r) => r.id === "plan.lines")?.content).toContain("직접 차량출입 불허");
    expect(rows.find((r) => r.id === "plan.guide")?.content).toContain("생태면적률");
  });
});

describe("용도 문구 정리", () => {
  it("결정조서 원문을 짧은 용도명·층 구분으로", async () => {
    const { groupUses } = await import("../lib/review/seoul-plan-rows");
    const g = groupUses("&lt;전층&gt; \n- 건축법시행령별표1제3,4호의근린생활시설중사무소 \n- 건축법시행령별표1제11호의노유자시설중아동관련시설,노인복지시설\n&lt;1층&gt;\n- 건축법시행령별표1제3호의제1종근린생활시설중소매점,휴게음식점");
    expect(g).toEqual([{ scope: "전층", items: ["사무소", "아동관련시설", "노인복지시설"] }, { scope: "1층", items: ["소매점", "휴게음식점"] }]);
  });
});
