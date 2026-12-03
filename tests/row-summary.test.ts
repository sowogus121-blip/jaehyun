import { describe, expect, it } from "vitest";
import { rowSummary } from "../lib/review/row-summary";
import type { ReviewRow } from "../lib/review/types";

const r = (id: string, content: string, note = ""): ReviewRow => ({ id, group: id, section: "site", content, law: "", note, status: "verified", sources: [], origin: "auto" });

describe("행별 결론 한 줄 (요약본)", () => {
  it("접도: 차량 출입 도로와 공공공지 면", () => {
    expect(rowSummary(r("site.road", "· 지적 접도: 북서측 29.7m — 333(도) 폭 최대 20m (고등로34번길)\n· 남동측 31m — 337-2(도) = 공공공지 결정 필지 (차량 출입 불가 가능 · 너머 도로는 보행 접근만)\n· 도로접면: 중로한면")))
      .toBe("차량 출입: 북서 고등로34번길 ≤20m · 남동 공공공지(차량 불가)");
  });
  it("건폐·용적, 높이, 매입제외, 0.3대", () => {
    expect(rowSummary(r("plan.bcrfar", "건폐율 70% 이하\n용적률 500% 이하 (C-4-3)"))).toBe("건폐율 70% · 용적률 500%");
    expect(rowSummary(r("plan.height", "**고도제한: 지상 45m(약 14층) 이하는 걸리지 않음** — 45m 넘게 지을 때만 표면높이 확인\n· 비행안전 제6구역"))).toBe("고도제한: 지상 45m(약 14층) 이하는 걸리지 않음");
    expect(rowSummary(r("lh.exclusions", "④ 현장 확인 — 민간 사격장 실내사격장(476m)\n② 설계로 충족 — 최저주거기준"))).toBe("해당 없음 · 확인 1건 (④)");
    expect(rowSummary(r("park.lh03", "조건 충족 시 0.3대/호", "청년형 미적용(역세권 500m 초과) · 고령자형은 가능"))).toContain("고령자형만");
  });
  it("결론이 60자를 넘지 않게", () => {
    const long = "가".repeat(200);
    expect(rowSummary(r("site.location", long)).length).toBeLessThanOrEqual(64);
  });
});
