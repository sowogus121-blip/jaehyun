import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { findParcelBlock, findBuildingRule, buildingTableUnchanged, apartmentProhibited, officetelProhibited, labelCovers } from "../lib/review/gosi-decision";
import { placeLotOf } from "../lib/review/plan-decision";

const fx = (n: string) => readFileSync(join(__dirname, "fixtures", n), "utf8");

describe("결정고시 가구·획지·건축물 결정 추출", () => {
  const g2018 = fx("osong-2018-698-excerpt.txt");
  const g2024 = fx("osong-2024-948-p53-55.txt");
  it("2018-698: 만수리 866 → 상업4 가구5 획지1, C1 80%/1,000%", () => {
    expect(findParcelBlock(g2018, "만수리", "866")).toMatchObject({ label: "상업4", block: "5", lot: "1", area: 513.7 });
    expect(findBuildingRule(g2018, "상업4")).toMatchObject({ use: "C1", bcr: 80, far: 1000 });
    expect(findBuildingRule(g2018, "상업1")).toMatchObject({ use: "C2", bcr: 80, far: 800 });
    expect(buildingTableUnchanged(g2018)).toBe(false);
  });
  it("2024-948(기정·변경 열): 지번은 찾고 건축물 결정조서는 변경없음", () => {
    expect(findParcelBlock(g2024, "만수리", "870")).toMatchObject({ label: "상업4", block: "5", lot: "4", area: 514.6 });
    expect(findParcelBlock(g2024, "만수리", "868")).toBeNull();
    expect(findBuildingRule(g2024, "상업4")).toBeNull();
    expect(buildingTableUnchanged(g2024)).toBe(true);
  });
  it("주소에서 리·지번", () => {
    expect(placeLotOf("충청북도 청주시 흥덕구 오송읍 만수리 866")).toEqual({ place: "만수리", lot: "866" });
    expect(placeLotOf("서울특별시 노원구 상계동 1268")).toEqual({ place: "상계동", lot: "1268" });
  });
});

import { planNameOf, regionRelevant } from "../lib/review/plan-decision";
describe("결정고시 후보 정리", () => {
  it("계획 이름", () => {
    expect(planNameOf("[변경] 오송생명과학단지 산업단지계획 변경 및 지형도면")).toBe("오송생명과학단지");
    expect(planNameOf("[변경] 오송생명과학단지 개발사업 실시계획(변경) 승인 고시")).toBe("오송생명과학단지");
  });
  it("다른 지역 고시 제외", () => {
    const addr = "충청북도 청주시 흥덕구 오송읍 만수리 866";
    expect(regionRelevant({ seq: "1", gosiNo: "경기도 용인시 고시 제2026-240호", title: "오송…", date: null, agency: "경기도 용인시" }, addr, ["오송"])).toBe(false);
    expect(regionRelevant({ seq: "2", gosiNo: "국토교통부 고시 제2024-948호", title: "[변경] 오송생명과학단지 산업단지계획 변경 및 지형도면", date: null, agency: "국토교통부" }, addr, ["오송"])).toBe(true);
    expect(regionRelevant({ seq: "3", gosiNo: "충청북도 청주시 고시 제2026-70호", title: "x", date: null, agency: "충청북도 청주시" }, addr, ["오송"])).toBe(true);
  });
});
describe("계획 이름 (도시관리계획 괄호)", () => {
  it("상계역 주변", () => expect(planNameOf("[변경] 도시관리계획(상계역 주변 지구단위계획) 결정(경미한 변경) 및 지형도면 고시")).toBe("상계역 주변"));
});

describe("HWP 고시문(표 셀이 한 줄씩) — 수원고등 지구단위계획 2025-371", () => {
  const g = fx("suwon-godeung-2025-371.txt");
  it("고등동 336-2 → 준주거용지 획지 C-4-3 (1,079.2㎡)", () => {
    expect(findParcelBlock(g, "고등동", "336-2")).toMatchObject({ label: "C-4-3", area: 1079.2 });
  });
  it("C-4-3: C-2~C-7 결정내용 — 건폐 70%·용적 500%, 공동주택 불허, 업무시설(오피스텔) 허용, 건축지정선 3m", () => {
    const r = findBuildingRule(g, "C-4-3")!;
    expect(r).toMatchObject({ bcr: 70, far: 500 });
    expect(r.useText).toContain("제14호 업무시설");
    expect(r.useText).not.toContain("공공건설임대주택");
    expect(apartmentProhibited(r.useText)).toBe(true);
    expect(officetelProhibited(r.useText)).toBe(false);
    expect(r.setback).toContain("건축지정선");
    expect(r.setback).not.toContain("18.5m도로");
  });
  it("C-1은 공공건설임대주택 지정 — 용적 300%, 주택 허용", () => {
    const r = findBuildingRule(g, "C-1")!;
    expect(r.far).toBe(300);
    expect(apartmentProhibited(r.useText)).toBe(false);
  });
  it("획지 범위 표기 판정", () => {
    expect(labelCovers("C-2 ~ C-7", "C-4-3")).toBe(true);
    expect(labelCovers("C-4", "C-4-3")).toBe(true);
    expect(labelCovers("C-1", "C-4-3")).toBe(false);
    expect(labelCovers("A", "A-1")).toBe(true);
  });
});

describe("PDF 고시문(행 한 줄·셀 머리 붙음) — 수원고등 2025-371 재게시본", () => {
  const g = fx("suwon-godeung-2025-371-pdf.txt");
  it("획지 행 'C-4-3 고등동 336-2대 1,079.2'와 C-2 ~ C-7 결정내용", () => {
    expect(findParcelBlock(g, "고등동", "336-2")).toMatchObject({ label: "C-4-3", area: 1079.2 });
    const r = findBuildingRule(g, "C-4-3")!;
    expect(r).toMatchObject({ bcr: 70, far: 500 });
    expect(r.height).toBe("∙비행안전 6구역 높이제한 이내");
    expect(r.setback).toContain("건축선 길이의 3분의 2");
    expect(apartmentProhibited(r.useText)).toBe(true);
    expect(officetelProhibited(r.useText)).toBe(false);
    expect(findBuildingRule(g, "A-1")).toMatchObject({ bcr: 30, far: 210 });
  });
});
