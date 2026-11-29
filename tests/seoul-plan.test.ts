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
