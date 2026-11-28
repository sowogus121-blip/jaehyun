import { describe, it, expect } from "vitest";
import { matchLibrary, cheonhoBlockOf, autoBlockOf } from "../lib/review/library";

const ADDR = "서울특별시 강동구 천호동 416-3";

describe("천호·성내 재정비촉진지구 존치관리구역 (천호동 416-3)", () => {
  it("2026-393호 결정조서로 가구 A4를 찾는다", () => {
    expect(cheonhoBlockOf(ADDR)).toBe("A4");
    expect(autoBlockOf(ADDR)).toBe("A4");
    expect(cheonhoBlockOf("서울특별시 강동구 천호동 416-30")).toBe("");
  });

  it("결정도 값(800/880/1,600%, 60%, 120m)과 불허1·주거복합 조건을 적용한다", () => {
    const ctx = { address: ADDR, zones: ["일반상업지역"], districtPlan: true, blockNo: "" };
    const ids = matchLibrary(ctx).map((e) => e.id);
    expect(ids).toContain("cheonho-seongnae-renewal");
    // 서울 주거복합 기본 항목보다 뒤에 적용돼야 계획값이 남는다
    expect(ids.indexOf("cheonho-seongnae-renewal")).toBeGreaterThan(ids.indexOf("seoul-commercial-mixed"));
    const rows = matchLibrary(ctx).find((e) => e.id === "cheonho-seongnae-renewal")!.rows(ctx);
    const get = (id: string) => rows.find((r) => r.id === id)!;
    expect(get("plan.bcrfar").params).toMatchObject({ bcr: 60, far: 800, relaxedFar: 880 });
    expect(get("plan.height").params).toMatchObject({ maxHeight: 120 });
    expect(get("plan.use").params).toMatchObject({ useApartment: "conditional", useOfficetel: "allowed", residentialFarCap: 400, nonResidentialMinRatio: 10 });
    expect(get("park.urban").params?.parkingUrbanTiers).toEqual([{ maxArea: 30, ratio: 0.7 }, { maxArea: 60, ratio: 0.8 }]);
    expect(get("zone.renewal-promotion").status).toBe("verified");
    expect(get("zone.renewal-promotion").content).toContain("존치관리구역");
  });
});
