import { describe, expect, it } from "vitest";
import { FormulaEvaluator } from "../lib/report/formula-eval";

const sheet = (cells: Record<string, string | number>) => new FormulaEvaluator({ get: (a) => cells[a] });

describe("개요표 수식 계산기", () => {
  it("산술·참조·문자열 결합·IF", () => {
    const ev = sheet({ A1: 10, A2: 2.5, B1: "=A1*A2+1", B2: '=IF($A$1>5,"큼","작음")&" "&TEXT(A2/10,"0.0%")', B3: "=SUM(A1:A3)" });
    expect(ev.value("B1")).toBe(26);
    expect(ev.value("B2")).toBe("큼 25.0%");
    expect(ev.value("B3")).toBe(12.5);
  });
  it("빈칸·문자열 범위 처리와 집계 함수", () => {
    const ev = sheet({ A1: 3, A2: "", A3: 0, B1: "x", B2: 2, C1: '=COUNTIF(A1:A3,">0")', C2: "=SUMPRODUCT(A1:A2,B1:B2)", C3: "=ROUNDUP(1.01,0)+ROUNDDOWN(2.9,0)", C4: '=IF(A2="","빈칸","값")', C5: "=IF(A9=0,1,2)" });
    expect(ev.value("C1")).toBe(1);
    expect(ev.value("C2")).toBe(0);
    expect(ev.value("C3")).toBe(4);
    expect(ev.value("C4")).toBe("빈칸");
    expect(ev.value("C5")).toBe(1);
  });
  it("0으로 나누면 오류값", () => {
    expect(sheet({ A1: "=1/0" }).value("A1")).toEqual({ error: "#DIV/0!" });
  });
});
