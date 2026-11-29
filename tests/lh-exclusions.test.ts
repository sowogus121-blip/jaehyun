import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { extractLhExclusions, assessLhExclusion } from "../lib/review/lh-exclusions";

const text = readFileSync(new URL("./fixtures/lh-chungbuk-2026-exclusions.txt", import.meta.url), "utf8");

describe("LH 매입제외 ①~⑱ 전체 대조 (2026 충북본부 공고)", () => {
  const ex = extractLhExclusions(text);
  it("18개 항목을 번호 순서대로 추출", () => {
    expect(ex.map((e) => e.no).join("")).toBe("①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱");
    expect(ex[16].text).toContain("기계식 주차");
  });
  const base = { designations: [] as string[], urbanArea: true, roadFronting: true };
  it("재정비촉진지구: 촉진구역은 제외, 존치관리구역은 조건부", () => {
    expect(assessLhExclusion(ex[0], { ...base, designations: ["재정비촉진지구"] }).verdict).toBe("excluded");
    expect(assessLhExclusion(ex[0], { ...base, designations: ["재정비촉진지구"], renewalRetained: true }).verdict).toBe("conditional");
    expect(assessLhExclusion(ex[0], base).verdict).toBe("clear");
  });
  it("주변 시설 검색 결과로 ④를 판정", () => {
    expect(assessLhExclusion(ex[3], { ...base, nearby: [] }).verdict).toBe("clear");
    expect(assessLhExclusion(ex[3], { ...base, nearby: [{ kind: "주유소", name: "○○주유소", distance: 30 }] }).verdict).toBe("excluded");
    expect(assessLhExclusion(ex[3], base).verdict).toBe("check");
  });
  it("설계·서류 항목 구분", () => {
    expect(assessLhExclusion(ex[5], base).verdict).toBe("design");      // 지하 세대
    expect(assessLhExclusion(ex[6], base).verdict).toBe("applicant");   // 법률상 제한사유
    expect(assessLhExclusion(ex[16], base).verdict).toBe("design");     // 기계식
    expect(assessLhExclusion(ex[17], base).verdict).toBe("applicant");  // 토지소유권
  });
});
