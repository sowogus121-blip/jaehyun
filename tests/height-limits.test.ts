import { describe, it, expect } from "vitest";
import { parseAirDefenseAmsl, parseFlightSafety, flightSafetyLimit, airDefenseLimit } from "../lib/review/height-limits";
import { parseEumDesignationText } from "../lib/review/eum-shared";

const EUM = "대공방어협조구역(위탁고도:해발163m(지반+건축+옥탑 등))<군사기지 및 군사시설 보호법>, 비행안전제3구역(전술)(2025-09-29)(군사시설보호구역 변경(자세한사항은 국방부고시 2025-36호 참조))<군사기지 및 군사시설 보호법>";
const CHEONHO = { lat: 37.5395, lon: 127.1259 };

describe("군사 고도제한 환산", () => {
  it("토지이음 원문에서 위탁고도·비행안전 구역을 읽는다", () => {
    expect(parseAirDefenseAmsl(EUM)).toBe(163);
    expect(parseFlightSafety(EUM)).toEqual({ zone: 3, kind: "전술" });
    const html = "<td>다른 법령 등에 따른 지역ㆍ지구등</td><td>" + EUM + "</td><th>「토지이용규제 기본법 시행령」</th>";
    expect(parseEumDesignationText(html)).toContain("해발163m");
  });

  it("대공방어: 해발 163m − 지반고 25m = 지상 138m", () => {
    expect(airDefenseLimit(163, 25).aboveGround).toBe(138);
    expect(airDefenseLimit(163, null).aboveGround).toBeNull();
  });

  it("비행안전 전술 제3구역(서울공항 접근수평표면): 20.8+152 − 25 = 지상 147.8m", () => {
    const l = flightSafetyLimit({ zone: 3, kind: "전술" }, CHEONHO, 25);
    expect(l.aboveGround).toBe(147.8);
    expect(l.verified).toBe(true);
  });

  it("표면높이가 낮아도 전술 제3·5·6구역은 지상 45m까지 허용", () => {
    expect(flightSafetyLimit({ zone: 3, kind: "전술" }, CHEONHO, 140).aboveGround).toBe(45);
  });

  it("기지 자료가 없는 구역은 산정하지 않는다", () => {
    expect(flightSafetyLimit({ zone: 4, kind: "전술" }, CHEONHO, 25).aboveGround).toBeNull();
  });
});

import { seoulStreetHeight, streetAlpha, nearestAirBase } from "../lib/review/height-limits";

describe("서울 가로구역별 높이 (고시 2024-300 산정구역)", () => {
  it("높이계수 α: 4m 2.0 · 8m 1.6 · 12m 1.2→12m 초과 1.5", () => {
    expect(streetAlpha(4)).toBe(2);
    expect(streetAlpha(8)).toBeCloseTo(1.6);
    expect(streetAlpha(15)).toBe(1.5);
  });
  it("H=(W+L/2)×α — 8m 도로, 깊이 약 30m → 약 36.8m", () => {
    const d = 30 / 111_320;
    const lat = 37.5;
    const bbox: [number, number, number, number] = [127, lat, 127 + d / Math.cos((lat * Math.PI) / 180), lat + d];
    const h = seoulStreetHeight({ zone: "일반상업지역", roads: [{ name: "소로2류(폭 8m~10m)", minWidth: 8 }], bbox })!;
    expect(h.aboveGround).toBeCloseTo(36.8, 0);
  });
  it("47개 지정구역 가로에 접하면 블록 높이표 대조로 안내", () => {
    expect(seoulStreetHeight({ zone: "일반상업지역", roads: [{ name: "천호대로", minWidth: 50 }], bbox: null })!.label).toContain("지정구역");
    expect(seoulStreetHeight({ zone: "일반상업지역", roads: [{ name: "천호대로155길", minWidth: 6 }], bbox: null })!.label).not.toContain("지정구역");
  });
  it("주거지역은 대상 아님", () => {
    expect(seoulStreetHeight({ zone: "제3종일반주거지역", roads: [], bbox: null })).toBeNull();
  });
  it("가까운 군 비행장: 청주·광주·대구·원주 AIP 표고", () => {
    expect(nearestAirBase({ lat: 36.65, lon: 127.45 })!.id).toBe("RKTU");
    expect(nearestAirBase({ lat: 35.88, lon: 128.62 })!.id).toBe("RKTN");
    expect(nearestAirBase({ lat: 33.5, lon: 126.5 })).toBeNull();
  });
});

describe("대공방어 위탁고도 표기 변형", () => {
  it("'위탁고도:' 없이 '해발134m' 로만 적힌 표기", async () => {
    const { parseAirDefenseAmsl } = await import("../lib/review/height-limits");
    expect(parseAirDefenseAmsl("대공방어협조구역(해발134m(지반+건축+옥탑 등))<군사기지 및 군사시설 보호법>")).toBe(134);
    expect(parseAirDefenseAmsl("대공방어협조구역(위탁고도:해발163m(지반+건축+옥탑 등))")).toBe(163);
  });
});

describe("비행안전 제6구역(전술) — 표면높이 미산정이어도 판정은 분명하게", () => {
  it("수원 고등동: 지상 45m까지 제한 없음 · 가장 가까운 기지는 수원비행장", () => {
    const l = flightSafetyLimit({ zone: 6, kind: "전술" }, { lat: 37.2745, lon: 127.0035 }, 40);
    expect(l.freeUpTo).toBe(45);
    expect(l.aboveGround).toBeNull();
    expect(l.base).toContain("수원비행장");
  });
});
