import { describe, expect, it } from "vitest";
import { noteLine, rowSummary } from "../lib/review/row-summary";
import { tableSetback, bulletSetback } from "../lib/review/build-rows";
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
  it("애매한 '검토/확인' 대신 결론 (비산동 559 사례)", () => {
    expect(rowSummary(r("plan.relax", "**완화 미적용 — 기본 용적률로 산정**\n안양시 도시계획 조례에서 …"))).toBe("완화 미적용 (기본 용적률)");
    expect(rowSummary(r("plan.height", "**높이 제한 없음** — 고도지구·가로구역 최고높이 지정 없음 · 일반상업지역은 정북일조 사선도 없음 → 층수는 용적률·건폐율로 결정")))
      .toMatch(/^높이 제한 없음 — 일반상업지역은 정북일조/);
    expect(rowSummary(r("type.approval", "**일반상업지역: 주상복합(주택 연면적 90% 미만·300세대 미만) → 건축허가** (주택법 시행령 제27조제4항제1호) · …\n· 원문")))
      .toBe("주상복합(주택 90% 미만·300세대 미만) → 건축허가");
    expect(rowSummary(r("bld.openspace", "**오피스텔 안: 대상** — 용적률 800% 다 쓰면 약 5,946㎡ ≥ 5,000㎡ (오피스텔 바닥면적 5,000㎡ 미만으로 계획하면 제외)\n공동주택·도생은 대상 용도 아님")))
      .toBe("오피스텔 안: 대상 — 용적률 800% 다 쓰면 약 5,946㎡ ≥ 5,000㎡");
    expect(rowSummary(r("park.lh03", "**고령자형만 0.3대/세대** (전용 29~30㎡ 미만·승강기 필수) · **청년형 불가** — 안양역 999m·대림대학교입구 551m (500m 밖)\n도생·공동주택만 해당")))
      .toMatch(/^고령자형만 0\.3대\/세대 · 청년형 불가 — 안양역 999m.*오피스텔은 시 확인$/);
    const sb = "건축선에서: **공동주택** 3m (상업지역 주상복합) / **오피스텔(업무시설)** 1.5m (바닥면적 2,000㎡ 이상, 미만 1m)\n인접대지경계선에서: **공동주택** 상업지역·스프링클러 설치 시 **적용 제외** / **오피스텔(업무시설)** 1m (바닥면적 2,000㎡ 이상, 미만 0.5m)";
    expect(rowSummary(r("bld.setback", sb))).toBe("건축선 공동주택 3m·오피스텔 1.5m / 인접대지 공동주택 제외·오피스텔 1m");
  });
  it("표 형식 '대지의 공지' 별표: 용도지역에 맞는 칸 (안양시 건축 조례 별표 3)", () => {
    const raw = "[별표 3]\n1. 건축선으로부터 건축물까지 띄어야 하는 거리\n대상 건축물\n지역구분\n띄어야\n하는 거리\n라.공동주택\n아파트\n(폭 12미터 이상 도로에 접한 부분 또는 대지내 총 세대수 30세대 미만 아파트)\n모든 지역\n5미터 이상\n(3미터 이상)\n주상복합아파트\n상업지역\n3미터 이상\n마. 그 밖의\n건축물\n건축물의 바닥면적의 합계가\n2,000제곱미터 이상인 건축물\n모든 지역\n1.5미터 이상\n그 밖의 모든 건축물\n모든 지역\n1미터 이상\n2. 인접대지경계선으로부터 건축물까지 띄어야 하는 거리\n대상 건축물\n지역구분\n마.공동주택(상업지역에서 건축하는 공동주택으로서 스프링클러나 그 밖에 이와 비슷한 자동식 소화설비를 설치한 공동주택은 제외한다)\n아파트\n모든 지역\n5미터 이상\n(다만, 15층 이하는\n3미터 이상)\n바. 그  밖의\n건축물\n건축물의 바닥면적의 합계가\n2,000 제곱미터 이상인 건축물\n모든 지역\n1미터 이상\n건축물의 바닥면적의 합계가  2,000 제곱미터 미만인 건축물\n모든 지역\n0.5미터 이상";
    expect(tableSetback(raw, "일반상업지역")?.lines).toEqual([
      "건축선에서: **공동주택** 3m (상업지역 주상복합) / **오피스텔(업무시설)** 1.5m (바닥면적 2,000㎡ 이상, 미만 1m)",
      "인접대지경계선에서: **공동주택** 상업지역·스프링클러 설치 시 **적용 제외** / **오피스텔(업무시설)** 1m (바닥면적 2,000㎡ 이상, 미만 0.5m)",
    ]);
    expect(tableSetback(raw, "제3종일반주거지역")?.lines[1]).toContain("5m (15층 이하 3m)");
    expect(tableSetback("1. 건축선 … 가. 공동주택 • 아파트 : 3미터 이상", "")).toBeNull();
  });
  it("비고 칸: 판정·거리만 남기고 상투 문구 제외", () => {
    expect(noteLine("불가(청년형): 역 출구·대학 교문 500m 밖 · 고령자형은 입지 무관 · 안양역 역사 중심까지 직선 999m · 조문 자동 수집 · 내용 확인 후 수치 입력·확정"))
      .toBe("불가(청년형): 역 출구·대학 교문 500m 밖 · 고령자형은 입지 무관 · 안양역 역사 중심까지 직선 999m");
    expect(rowSummary(r("bld.amenity", "**LH 공고: 경비실 50세대 이상 · 관리사무소 150세대 이상 (3인 이상 사무공간 + 종사자 휴게실)**\n…"))).toContain("관리사무소 150세대↑");
  });
  it("결론이 60자를 넘지 않게", () => {
    const long = "가".repeat(200);
    expect(rowSummary(r("site.location", long)).length).toBeLessThanOrEqual(64);
  });
});

describe("부설주차 기준 문구: 결정 기준을 먼저", async () => {
  const { describeTiers } = await import("../lib/review/parking-rules");
  it("안양: 85㎡ 이하는 세대당 1대가 결정, 85㎡ 초과만 70㎡당", () => {
    expect(describeTiers([{ maxArea: 85, sqmPerStall: 85, ratio: 1 }, { sqmPerStall: 70, ratio: 1 }], "세대")).toBe("세대당 1대 (전용 85㎡ 초과 세대는 전용 70㎡당 1대)");
    expect(describeTiers([{ maxArea: 85, sqmPerStall: 85, ratio: 1 }, { sqmPerStall: 70, ratio: 1 }], "호")).toBe("호당 1대 (전용 85㎡ 초과 호는 전용 70㎡당 1대)");
  });
  it("도생 구간별 대수", () => {
    expect(describeTiers([{ maxArea: 30, strict: true, ratio: 0.7 }, { maxArea: 60, ratio: 0.9 }, { ratio: 1 }], "세대")).toBe("세대당 0.7대(전용 30㎡ 미만) · 0.9대(전용 60㎡ 이하) · 1대(전용 60㎡ 초과)");
  });
});

describe("의정부형 항목식 대지안의공지 별표", () => {
  const SB = "1. 건축선으로 부터 건축물까지 띄어야 하는 거리\n다. 공동주택\nㆍ아파트 : 3미터이상\nㆍ연립주택 : 2미터 이상\n마. 가~라에서 정하지 않은 건축물. 다만, 신축 및 수평 증축에 한 함\nㆍ폭 12미터 이상 도로 : 1미터 이상\n2. 인접대지경계선으로 부터 건축물까지 띄어야 하는 거리\n라. 공동주택\n(상업지역에서 건축하는 공동주택 제외)\nㆍ아파트 : 6미터 이상\n마. 가～라에서 정하지 않는 건축물\nㆍ0.5미터 이상";
  it("상업지역: 인접대지 공동주택 적용 제외, 오피스텔은 기타 건축물 값", () => {
    expect(bulletSetback(SB, "일반상업지역")?.lines).toEqual([
      "건축선에서: **공동주택** 3m (아파트) / **오피스텔(업무시설)** 1m (폭 12m 이상 도로만 — 그보다 좁은 도로는 0m)",
      "인접대지경계선에서: **공동주택** 상업지역 **적용 제외** / **오피스텔(업무시설)** 0.5m",
    ]);
    expect(bulletSetback(SB, "제3종일반주거지역")?.lines[1]).toContain("6m (아파트)");
    expect(rowSummary(r("bld.landscape", "**연면적 2,000㎡ 이상 → 대지면적의 15% · 1,000~2,000㎡ → 대지면적의 10%**"))).toBe("조경 15% (연면적 2,000㎡ 이상) · 그 아래 구간은 낮아짐");
  });
});
