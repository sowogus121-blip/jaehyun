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
