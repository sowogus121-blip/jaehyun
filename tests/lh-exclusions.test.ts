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
    // 공고 문언은 '사격장이 있는 군부대' — 민간 실내사격장은 확인 대상(매입제외 아님)
    expect(assessLhExclusion(ex[3], { ...base, nearby: [{ kind: "사격장", name: "○○실내사격장", distance: 476 }] }).verdict).toBe("check");
    expect(assessLhExclusion(ex[3], { ...base, nearby: [{ kind: "사격장", name: "○○사단 군부대 사격장", distance: 300 }] }).verdict).toBe("excluded");
    expect(assessLhExclusion(ex[3], { ...base, nearby: [{ kind: "화장장", name: "○○화장품", distance: 100 }] }).verdict).toBe("clear");
  });
  it("설계·서류 항목 구분", () => {
    expect(assessLhExclusion(ex[5], base).verdict).toBe("design");      // 지하 세대
    expect(assessLhExclusion(ex[6], base).verdict).toBe("applicant");   // 법률상 제한사유
    expect(assessLhExclusion(ex[16], base).verdict).toBe("design");     // 기계식
    expect(assessLhExclusion(ex[17], base).verdict).toBe("applicant");  // 토지소유권
  });
});

describe("2026 서울·충북 공고 추가 항목", () => {
  const base = { designations: [] as string[], urbanArea: true, roadFronting: true };
  const item = (text: string) => ({ no: "⑱", text });
  it("내진설계범주 D·고층건축물·지구단위 용도·선반영", () => {
    expect(assessLhExclusion(item("높이 60m를 초과하는 건축물 중 내진설계범주 “D”에 해당하여 특수전 단벽을 설치하는 등의 조치가 필요한 건축물"), base).verdict).toBe("design");
    expect(assessLhExclusion(item("건축법 제2조에 따른 고층건축물(층수 30층 이상이거나 높이가 120m이상), 지하 안전평가 대상 건축물(굴착깊이 20미터 이상)"), base).verdict).toBe("design");
    const dp = item("매도신청토지의 현재 지구단위계획상 신축매입임대주택 건축(설계)이 불가한 경우");
    expect(assessLhExclusion(dp, { ...base, planPermitsHousing: true }).verdict).toBe("clear");
    expect(assessLhExclusion(dp, { ...base, planPermitsHousing: false }).verdict).toBe("excluded");
    expect(assessLhExclusion(dp, { ...base, inDistrictPlan: false }).verdict).toBe("clear");
    expect(assessLhExclusion(item("지구단위계획 및 관련법령이 변경될 것으로 판단하여 설계도면에 선반영하여 작성한 경우"), base).verdict).toBe("design");
  });
});
