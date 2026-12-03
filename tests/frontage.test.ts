import { describe, expect, it } from "vitest";
import { analyzeFrontage, annotateRoadEdges, capRoadWidthsBySiteRoads, frontageLines, type CadastralParcel, type LonLat } from "../lib/review/frontage";
import { extractLhKeyClauses } from "../lib/review/lh-key-clauses";

// 경위도 근사: 위도 37.54에서 1m ≈ 경도 1.1327e-5°, 위도 9.0466e-6°
const O: LonLat = [127.14, 37.54];
const m = (x: number, y: number): LonLat => [O[0] + x * 1.1327e-5, O[1] + y * 9.0466e-6];
const rect = (x0: number, y0: number, x1: number, y1: number): LonLat[][] => [[m(x0, y0), m(x1, y0), m(x1, y1), m(x0, y1), m(x0, y0)]];

describe("지적 접도 판정", () => {
  // 대지 24×48m, 서측 32m 도로, 북·동·남은 대지
  const parcels: CadastralParcel[] = [
    { pnu: "S", jibun: "348-2", jimok: "대", rings: rect(0, 0, 24, 48) },
    { pnu: "R", jibun: "344-7", jimok: "도", rings: rect(-32, -40, 0, 90) },
    { pnu: "N", jibun: "348-1", jimok: "대", rings: rect(0, 48, 24, 70) },
    { pnu: "E", jibun: "348-4", jimok: "대", rings: rect(24, -10, 50, 60) },
    { pnu: "Q", jibun: "348-5", jimok: "대", rings: rect(0, -20, 24, 0) },
    { pnu: "B", jibun: "368-5", jimok: "주", rings: rect(-60, -40, -32, 90) },
  ];
  it("서측 도로 1면만, 폭 약 32m", () => {
    const f = analyzeFrontage(parcels, ["S"], [{ name: "양재대로", lines: [[m(-16, -40), m(-16, 90)]] }])!;
    expect(f.roadEdges).toHaveLength(1);
    expect(f.roadEdges[0].side).toBe("서");
    expect(f.roadEdges[0].length).toBeCloseTo(48, 0);
    expect(f.roadEdges[0].roadWidth).toBeGreaterThanOrEqual(31);
    expect(f.roadEdges[0].roadWidth).toBeLessThanOrEqual(33);
    expect(f.roadEdges[0].roadName).toBe("양재대로");
    const lines = frontageLines(f).join("\n");
    expect(lines).toContain("서측 48m");
    expect(lines).toContain("348-1");
  });
  it("도로에 안 닿으면 맹지 경고", () => {
    const f = analyzeFrontage(parcels.filter((p) => p.pnu !== "R"), ["S"])!;
    expect(f.roadEdges).toHaveLength(0);
    expect(frontageLines(f)[0]).toContain("맹지");
  });
});

describe("LH 공고 전문 핵심조항", () => {
  const text = `◈ 50호 이상 접수건은 접수 마감 7일 전까지 사전컨설팅 신청 필수
-- 7 of 35 --
※ 근린생활시설은 매입하지 않으나, 다음에 따라 예외적으로 매입 가능.
ㅇ 원칙적으로 근린생활시설과 근생이 포함된 주택은 매입 지양.
㉯ (입주유형 혼합) 한 건물에 서로 다른 입주유형이 혼합된 계획은 가급적 지양
1. 신청접수 기간 : ‘26. 11. 06.(금) ∼ ’26. 11. 30.(월) (토,일,공휴일 제외)
2. 신청방법 : 우편접수 및 방문접수`;
  it("근생·사전컨설팅·혼합·접수", () => {
    const k = extractLhKeyClauses(text);
    const topics = k.map((c) => c.topic);
    expect(topics).toEqual(expect.arrayContaining(["근린생활시설", "사전컨설팅", "입주유형 혼합", "접수기간", "접수방법"]));
    expect(k.find((c) => c.topic === "근린생활시설")!.page).toBe(8);
  });
});

describe("접한 '도로' 필지의 토지이용계획 보정", () => {
  const parcels: CadastralParcel[] = [
    { pnu: "S", jibun: "336-2", jimok: "대", rings: rect(0, 0, 30, 36) },
    { pnu: "P", jibun: "337-2", jimok: "도", rings: rect(30, -20, 45, 60) },   // 동측: 공공공지로 결정된 '도' 지목 필지
    { pnu: "R", jibun: "333", jimok: "도", rings: rect(-60, -20, 0, 60) },    // 서측: 교차로 포함 큰 도로 필지(지적 폭 60m)
  ];
  it("공공공지 결정 필지는 차량 접도에서 빼고, 도시계획도로 결정 폭으로 상한", () => {
    const f = annotateRoadEdges(analyzeFrontage(parcels, ["S"])!, (pnu) => pnu === "P" ? [{ name: "공공공지", conflict: "포함" }] : pnu === "R" ? [{ name: "중로2류(폭 15m~20m)", conflict: "포함" }] : undefined);
    expect(f.roadEdges).toHaveLength(1);
    expect(f.roadEdges[0].neighbor).toContain("333");
    expect(f.roadEdges[0].roadWidth).toBe(20);
    expect(f.maxRoadWidth).toBe(20);
    const lines = frontageLines(f).join("\n");
    expect(lines).toContain("공공공지 결정 필지");
    expect(lines).toContain("폭 최대 20m");
  });
});

describe("교차로 묶음 도로 필지 폭 과대 추정 보정", () => {
  it("대지가 접한 도시계획도로 결정 폭(중로2류 20m)으로 상한", () => {
    const parcels: CadastralParcel[] = [
      { pnu: "S", jibun: "336-2", jimok: "대", rings: rect(0, 0, 30, 36) },
      { pnu: "R", jibun: "333", jimok: "도", rings: rect(-60, -20, 0, 60) },
    ];
    const f = capRoadWidthsBySiteRoads(analyzeFrontage(parcels, ["S"])!, [{ name: "중로2류(폭 15m~20m)", conflict: "접함" }]);
    expect(f.roadEdges[0].roadWidth).toBe(20);
    expect(f.roadEdges[0].widthUncertain).toBe(true);
  });
});
