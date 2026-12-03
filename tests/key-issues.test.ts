import { describe, it, expect } from "vitest";
import { keyIssuesRow } from "../lib/review/key-issues";
import type { ReviewRow } from "../lib/review/types";

const row = (id: string, params: ReviewRow["params"], content = ""): [string, ReviewRow] =>
  [id, { id, group: id, section: "planning", content, law: "", note: "", status: "verified", sources: [], origin: "auto", params }];

describe("핵심 검토사항", () => {
  it("지구단위 도생 주차조건과 0.3대 특례 충돌, 주거복합, LH 기계식, 매입제외를 함께 짚는다", () => {
    const rows = new Map<string, ReviewRow>([
      row("plan.use", { useApartment: "conditional", useUrban: "conditional", useOfficetel: "allowed", residentialFarCap: 400, residentialFarCapRelaxed: 600 }),
      row("park.urban", { parkingUrbanTiers: [{ maxArea: 30, ratio: 0.7 }, { maxArea: 60, ratio: 0.8 }], urbanParkingUseCondition: true }),
      row("park.lh03", { lhParking03: "conditional", transitReview: "within" }),
      row("park.mech.lh", { lhMechApartment: "prohibited", lhMechUrban: "allowed", lhMechOfficetel: "allowed", lhMechMaxPercent: 50 }),
      row("lh.exclusions", { lhExcavationDepth: 20 }, "① 조건부 — 재정비촉진지구 중 존치관리구역 → 지자체 의견\n② 설계로 충족 — 최저주거기준"),
    ]);
    const k = keyIssuesRow(rows)!;
    expect(k.content).toContain("주거복합만");
    expect(k.content).toContain("0.3대로 줄이면 불허");
    expect(k.content).toContain("기계식 도생·오피스텔만");
    expect(k.content).toContain("기계식 설치 지양");
    expect(k.content).toContain("존치관리구역");
    expect(k.content).not.toContain("설계로 충족");
    expect(k.content).toContain("굴착깊이 20m");
    // 분야별 한 줄 — 줄 수가 많지 않게
    expect(k.content.split("\n").length).toBeLessThanOrEqual(8);
  });
});
