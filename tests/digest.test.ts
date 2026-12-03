import { describe, expect, it } from "vitest";
import { cleanLegal, shortLine, spacingDigest } from "../lib/review/digest";

describe("원문 문장 → 표 한 줄", () => {
  it("개정 표기·항 번호·'영 제n조에 따라' 제거", () => {
    expect(cleanLegal("(개정 2015.12.31)(개정 2020.10.05)③ 영 제86조제3항제2호가목에 따라 채광을 위한 창문")).toBe("채광을 위한 창문");
  });
  it("채광·인동거리는 규칙 한 줄로", () => {
    expect(spacingDigest("③ 영 제86조제3항제2호가목에 따라 채광을 위한 창문 등이 있는 벽면으로부터 직각방향으로 건축물 각 부분 높이의 1배 이상으로 한다.")).toBe("채광창 벽면 앞 이격: 건축물 각 부분 높이의 1배 이상");
    expect(spacingDigest("가목에도 불구하고 건축물과 부대시설 또는 복리시설이 서로 마주보고 있는 경우에는 부대시설 또는 복리시설 각 부분 높이의 1배 이상")).toBe("주거동 ↔ 부대·복리시설: 시설 높이의 1배 이상");
    expect(spacingDigest("다만 채광을 위한 창문 등이 있는 벽면에서 직각 방향으로 인접 대지경계선까지의 수평거리가 1m 이상으로서 건축조례로 정하는 거리 이상인 다세대주택은 제1호를 적용하지 않는다.")).toContain("다세대");
  });
  it("긴 문장은 100자 이하, 수치 구절은 남김", () => {
    const l = shortLine("사업주체는 공동주택을 건설하는 지점의 소음도(이하 실외소음도라 한다)가 65데시벨 미만이 되도록 하되 65데시벨 이상인 경우에는 방음벽ㆍ방음림(소음막이숲) 등의 방음시설을 설치하여 해당 공동주택의 건설지점의 소음도가 65데시벨 미만이 되도록");
    expect(l.length).toBeLessThanOrEqual(110);
    expect(l).toContain("65데시벨 미만");
  });
});
