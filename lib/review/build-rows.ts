/**
 * 공식자료 조회 결과(SiteReviewResult) → 법규검토표 행.
 *
 * 우선순위: 검토자 수정 > 검증 근거 라이브러리(획지 > 지자체) > 국가법령정보 API 조문 자동추출 > 국가법령 일반기준(후보)
 * 계산 연동 수치는 행 상태가 verified/user일 때만 사용된다 (resolveParams 참고).
 */
import type { SiteReviewResult } from "../types";
import { findZone, LAW, lawUrl, ref, useRestrictionRef, SUNLIGHT_TEXT, SUNLIGHT_HIGHLIGHTS, OPEN_SPACE_ZONES, OPEN_SPACE_FLOOR_AREA } from "./national";
import { apartmentProhibited, officetelProhibited, summarizeAllowedUses, summarizeSetback } from "./gosi-decision";
import { matchLibrary, autoBlockOf, type LibraryContext, type RowPatch } from "./library";
import { findArticle, zoneRatio, type Article } from "./articles";
import { assessParcelAssembly } from "../parcel-assembly";
import { ORDINANCE_TOPICS, NATIONAL_ARTICLES, lhCriterionRow } from "./collect-topics";
import { classifyDesignations, NEW_TOWN_HINT } from "./special-zones";
import { seoulPlanRows } from "./seoul-plan-rows";
import { officetelAnnexLimits, roadSideMinWidth } from "./officetel-limits";
import { frontageLines } from "./frontage";
import { shortLine, spacingDigest, splitItems, dedupeLoose } from "./digest";
import { keyIssuesRow } from "./key-issues";
import { assessLhExclusion, VERDICT_LABEL, type ExclusionVerdict } from "./lh-exclusions";
import { nearestAirBase, seoulStreetHeight, airDefenseLimit, flightSafetyLimit, parseAirDefenseAmsl, parseFlightSafety, type HeightLimit } from "./height-limits";
import { keySentencesFor } from "../report/format";
import { extractParkingRules, extractLhMechRule, describeTiers, type ParkingRule } from "./parking-rules";
import type { FarOption, ReviewRow, RowStatus, SiteInput, SourceRef, UseKind } from "./types";
import { USE_SHORT } from "./types";


export const ROW_ORDER: Array<{ id: string; group: string; sub?: string; section: ReviewRow["section"] }> = [
  { id: "summary.key", group: "핵심 검토사항", section: "site" },
  { id: "site.location", group: "위치", section: "site" },
  { id: "site.area", group: "구역면적", section: "site" },
  { id: "site.assembly", group: "합필 검토", section: "site" },
  { id: "site.zone", group: "용도지역·지구", section: "site" },
  { id: "site.road", group: "접도 조건", section: "site" },
  { id: "site.building", group: "기존 건축물", section: "site" },
  { id: "site.overlay", group: "중첩 규제", section: "site" },
  { id: "plan.override", group: "상위계획 반영", section: "planning" },
  { id: "plan.district", group: "지구단위계획", section: "planning" },
  { id: "plan.gosi-bulk", group: "지구단위계획", sub: "일괄 변경고시", section: "planning" },
  { id: "plan.use", group: "건축행위 가능 여부", section: "planning" },
  { id: "plan.bcrfar", group: "건폐율 / 용적률", section: "planning" },
  { id: "plan.relax", group: "공공임대 용적률 완화", section: "planning" },
  { id: "plan.height", group: "최고높이", section: "planning" },
  { id: "plan.lines", group: "건축한계선·차량출입", section: "planning" },
  { id: "plan.guide", group: "지구단위계획", sub: "시행지침 기타 규제", section: "planning" },
  { id: "type.urban", group: "주택유형·사업승인", sub: "도시형생활주택 요건", section: "planning" },
  { id: "type.approval", group: "주택유형·사업승인", sub: "사업계획승인 대상", section: "planning" },
  { id: "bld.sunlight", group: "정북일조", section: "building" },
  { id: "bld.spacing", group: "채광·인동거리", section: "building" },
  { id: "bld.setback", group: "대지안의공지", section: "building" },
  { id: "bld.landscape", group: "조경", section: "building" },
  { id: "bld.openspace", group: "공개공지", section: "building" },
  { id: "bld.amenity", group: "부대복리시설", section: "building" },
  { id: "bld.safety", group: "피난·방화·승강기", section: "building" },
  { id: "bld.access", group: "장애인 편의시설", section: "building" },
  { id: "bld.noise", group: "소음방지", section: "building" },
  { id: "bld.green", group: "녹색건축·에너지", section: "building" },
  { id: "park.mech.ord", group: "기계식주차", sub: "조례", section: "parking" },
  { id: "park.mech.lh", group: "기계식주차", sub: "LH 기준", section: "parking" },
  { id: "park.ordinance", group: "주차", sub: "조례 기준", section: "parking" },
  { id: "park.apartment", group: "주차", sub: "공동주택", section: "parking" },
  { id: "park.urban", group: "주차", sub: "도시형생활주택", section: "parking" },
  { id: "park.officetel", group: "주차", sub: "오피스텔", section: "parking" },
  { id: "park.nonres", group: "주차", sub: "주거복합 비주거", section: "parking" },
  { id: "park.lh03", group: "주차", sub: "LH 0.3대 특례", section: "parking" },
  { id: "lh.notice", group: "LH 공고", sub: "적용 공고", section: "lh" },
  { id: "lh.scale", group: "LH 공고", sub: "최소 호수·평면", section: "lh" },
  { id: "lh.community", group: "LH 공고", sub: "커뮤니티·관리", section: "lh" },
  { id: "lh.exclusions", group: "LH 공고", sub: "매입제외 대조", section: "lh" },
  { id: "lh.key", group: "LH 공고", sub: "공고 전문 핵심조항", section: "lh" },
  { id: "lh.guide", group: "LH 공고", sub: "설계 가이드라인(’26.9)", section: "lh" },
];

const fmt = (n: number) => n.toLocaleString("ko-KR", { maximumFractionDigits: 2 });
const compact = (s: string) => s.replace(/\s+/g, "");

function articleRef(a: Article, highlights: string[] = []): SourceRef {
  return {
    title: a.sourceTitle, article: a.article, url: a.sourceUrl,
    excerpt: a.fullText ?? a.excerpt, verbatim: true, highlights, kind: "ordinance",
    effectiveDate: undefined,
  };
}

/** 특별시·광역시의 자치구 도시계획 조례는 도시계획위원회 운영만 정한다(용도지역 건축제한·건폐율·용적률은 시 조례). */
export const BOROUGH_PLAN_ORDINANCE = /(?:특별시|광역시|특별자치시)\s*[가-힣]+구\s*도시계획\s*조례/;
function pickOrdinance(review: SiteReviewResult | null, keyword: string) {
  const hits = (review?.ordinances ?? []).filter((o) => o.name.includes(keyword));
  return keyword.includes("도시계획") ? hits.find((o) => !BOROUGH_PLAN_ORDINANCE.test(o.name)) ?? hits[0] : hits[0];
}
function ordinanceUrl(review: SiteReviewResult | null, keyword: string) {
  return pickOrdinance(review, keyword)?.link;
}
function ordinanceRef(review: SiteReviewResult | null, keyword: string): SourceRef | null {
  const o = pickOrdinance(review, keyword);
  return o ? { title: o.name, url: o.link, effectiveDate: o.enforcementDate ?? undefined, kind: "ordinance" } : null;
}
function lawRef(review: SiteReviewResult | null, name: string, article?: string): SourceRef {
  const hit = review?.laws.find((l) => compact(l.name) === compact(name));
  return { ...ref(name, article), effectiveDate: hit?.enforcementDate ?? undefined };
}

function blank(id: string): ReviewRow {
  const t = ROW_ORDER.find((r) => r.id === id);
  return {
    id, group: t?.group ?? id, sub: t?.sub, section: t?.section ?? "extra",
    content: "", law: "", note: "", status: "missing", sources: [], origin: "auto",
  };
}

/** VWorld 레이어 또는 토지이용계획 '지구단위계획구역(포함·저촉)' */
export function districtPlanOf(review: SiteReviewResult | null): boolean {
  return Boolean(review?.districtPlan) || (review?.siteFacts?.designations ?? []).some((d) => /지구단위계획/.test(d.name) && d.conflict !== "접함");
}

function siteContext(site: SiteInput, review: SiteReviewResult | null): LibraryContext {
  const zones = [...new Set((review?.landUse ?? []).filter((l) => l.category === "용도지역").map((l) => l.name))];
  return {
    address: review?.location?.parcelAddress || review?.location?.address || site.address,
    zones,
    districtPlan: review ? districtPlanOf(review) : null,
    blockNo: compact(site.blockNo ?? "").toUpperCase(),
    extraParcels: site.extraParcels.filter(Boolean),
  };
}

export function buildRows(site: SiteInput, review: SiteReviewResult | null): ReviewRow[] {
  const rows = new Map<string, ReviewRow>();
  const put = (row: Partial<ReviewRow> & { id: string }) => {
    const base = rows.get(row.id) ?? blank(row.id);
    rows.set(row.id, { ...base, ...row, origin: "auto" } as ReviewRow);
  };
  const ctx = siteContext(site, review);
  const zoneNames = ctx.zones;
  const mixed = Boolean(review?.mixedUseZones) || zoneNames.length > 1;
  const zoneName = mixed ? "" : zoneNames[0] ?? "";
  const zone = zoneName ? findZone(zoneName) : null;
  const plans = ["apartment", "urban", "officetel"] as UseKind[];
  const uses = site.uses.length ? site.uses : plans;
  const cityPlan = ordinanceRef(review, "도시계획 조례");
  const cityBuilding = ordinanceRef(review, "건축 조례");
  const cityParking = ordinanceRef(review, "주차장");

  // ── 위치 / 면적 / 용도지역 ──
  const place = review?.location?.parcelAddress || review?.location?.address || site.address || "주소 미입력";
  const extra = site.extraParcels.filter(Boolean);
  put({
    id: "site.location",
    content: "· " + place + (extra.length ? `\n· 합필 대상 ${extra.length}필지: ${extra.join(", ")}` : ""),
    law: review?.location ? "VWorld 주소·지적 조회" : "",
    note: review?.location ? "" : "주소 좌표 미조회",
    status: review?.location ? "verified" : site.address ? "user" : "missing",
    sources: review?.location ? [{ title: "국가공간정보포털 VWorld", url: "https://www.vworld.kr", kind: "api" }] : [],
  });

  const land = review?.siteFacts?.land ?? null;
  const officialArea = land?.officialArea && (review?.parcels?.length ?? 1) <= 1 ? land.officialArea : null;
  const apiArea = officialArea ?? review?.parcel?.area ?? null;
  const override = site.siteAreaOverride && site.siteAreaOverride > 0 ? site.siteAreaOverride : null;
  const area = override ?? apiArea;
  put({
    id: "site.area",
    content: area ? `· ${fmt(area)}㎡` : "대지면적 미확보",
    law: override ? "검토자 입력 (토지대장·측량)" : officialArea ? "토지대장 (VWorld 토지특성정보)" : review?.parcel?.source ?? "토지대장",
    note: override
      ? (apiArea ? `조회값 ${fmt(apiArea)}㎡ 대신 입력값 적용` : "")
      : officialArea ? [land?.landCategory ? `지목 ${land.landCategory}` : "", "도로 편입·제외면적 별도 확인"].filter(Boolean).join(" · ")
      : [
        (review?.parcels?.length ?? 0) > 1 ? "합필 " + review!.parcels.map((x) => `${(x.location?.parcelAddress ?? x.inputAddress).split(/\s+/).slice(-1)[0]} ${x.parcel?.area != null ? fmt(x.parcel.area) + "㎡" : "?"}`).join(" + ") : "",
        review?.parcel?.approximate ? "지적도형 환산 개략면적 · 토지대장 대조 필요" : "도로 편입·제외면적 별도 확인",
      ].filter(Boolean).join(" · "),
    status: override ? "user" : apiArea ? (officialArea || !review?.parcel?.approximate ? "verified" : "candidate") : "missing",
    params: area ? { siteArea: area } : undefined,
    sources: officialArea ? [{ title: "VWorld 토지특성정보 (토지대장 면적)", url: "https://www.vworld.kr", kind: "api" }] : review?.parcel ? [{ title: review.parcel.source, url: "https://www.vworld.kr", kind: "api" }] : [],
    missing: area ? undefined : "토지대장 면적",
  });

  put({
    id: "site.zone",
    content: zoneNames.length ? "· " + zoneNames.join(" / ") + (mixed ? " (혼합 용도지역)" : "") : "용도지역 미조회",
    law: "국토계획법 제36조 · 토지이용계획확인서",
    note: mixed ? "필지·면적별 용도지역 분리 산정 필요 (가중평균 자동 적용 안 함)" : "",
    status: zoneNames.length ? (mixed ? "candidate" : "verified") : "missing",
    sources: [{ title: "토지이음 토지이용계획", url: "https://www.eum.go.kr", kind: "api" }],
  });

  const facts = review?.siteFacts;
  const designatedRoads = (facts?.designations ?? []).filter((d) => /^(광로|대로|중로|소로)\s*\d\s*류/.test(d.name))
    .map((d) => ({ name: d.name.replace(/\(.*$/, "").trim(), widthText: (d.name.match(/\(([^)]*m[^)]*)\)/)?.[1] ?? "") + (d.conflict ? ` · ${d.conflict}` : ""), minWidth: Number(d.name.match(/폭\s*(\d+)/)?.[1] ?? NaN) || null, source: "토지이용계획 도시계획시설(도로)" }));
  const allRoads = [...designatedRoads, ...(facts?.roads ?? []).filter((r) => !/규모 미표기|도로폭 미표기/.test(r.widthText) && !designatedRoads.some((d) => compact(r.name).startsWith(compact(d.name))))];
  const front = facts?.frontage ?? null;
  if (facts && (allRoads.length || land?.roadSide || front)) {
    const minWidth = Math.min(...allRoads.map((r) => r.minWidth ?? Infinity));
    put({
      id: "site.road",
      params: front ? { frontageRoadLength: front.roadLength, ...(front.maxRoadWidth ? { frontageMaxRoadWidth: front.maxRoadWidth } : {}) } : undefined,
      content: [...(front ? frontageLines(front) : []), land?.roadSide ? `· 도로접면: ${land.roadSide}` : "", ...allRoads.map((r) => `· ${r.name} (${r.widthText})`), ...(facts.roads ?? []).filter((r) => /도로폭 미표기/.test(r.widthText)).slice(0, 3).map((r) => `· 주변 도로명: ${r.name} (지적도상 접도 여부 별도)`)].filter(Boolean).join("\n"),
      law: "건축법 제44조(대지와 도로의 관계)·제46조(건축선의 지정)",
      note: [Number.isFinite(minWidth) && minWidth < 4 ? "폭 4m 미만 도로 포함: 건축선 후퇴 검토" : "", front ? "지적 접도는 연속지적도 경계 대조(도로 폭은 도로 지목 필지 폭 추정 ±1m) · 실제 포장폭·현황도로는 현장 확인" : "인접 여부·건축선·차량 진출입은 지적도 대조", land?.terrainShape ? `지형 ${land.terrainShape}·${land.terrainHeight ?? ""}` : ""].filter(Boolean).join(" · "),
      status: "verified",
      sources: [{ title: allRoads[0]?.source ?? "VWorld 토지특성정보", url: "https://www.vworld.kr", kind: "api" }],
    });
  } else if (facts) {
    put({ id: "site.road", content: "인접 도로 정보 미검출", law: "건축법 제44조·제46조", note: "지적도·도로대장 확인", status: "missing", sources: [], missing: "접도 도로 폭원" });
  }
  if (facts && (facts.buildings !== null || facts.permits !== null)) {
    const b = facts.buildings ?? [];
    const pm = facts.permits ?? [];
    put({
      id: "site.building",
      content: [
        ...(b.length ? b.map((x) => `· 건축물대장: ${x.name ? x.name + " · " : ""}${x.use} · 연면적 ${x.totalArea ? fmt(x.totalArea) + "㎡" : "-"} · ${x.floors}층 · 사용승인 ${x.approvedAt ?? "-"}`) : facts.buildings ? ["· 건축물대장 표제부 없음 (나대지 또는 미등재)"] : []),
        ...pm.slice(0, 5).map((x) => `· 인허가: ${x.use} · 연면적 ${x.totalArea ? fmt(x.totalArea) + "㎡" : "-"} · 허가 ${x.permittedAt ?? "-"} · 착공 ${x.startedAt ?? "-"} · 사용승인 ${x.approvedAt ?? "-"}`),
      ].join("\n"),
      law: "건축물대장 · 건축인허가 대장",
      note: pm.some((x) => x.permittedAt && !x.approvedAt) ? "유효한 허가 존재 가능: 변경·취소 여부 확인" : b.length ? "철거·멸실 및 명도 일정 확인" : "",
      status: "verified",
      sources: [{ title: "국토교통부 건축HUB (공공데이터포털)", url: "https://www.hub.go.kr", kind: "api" }],
    });
  }

  const assembly = review && review.parcels.length > 1 ? assessParcelAssembly(review) : null;
  if (assembly) {
    const w = assembly.weightedCandidate;
    put({
      id: "site.assembly",
      content: assembly.parcels.map((p) => `· ${p.address}: ${p.area ? fmt(p.area) + "㎡" : "면적 미확보"} · ${p.zone ?? "용도지역 미확인"}`).join("\n")
        + (assembly.totalArea ? `\n· 합계 ${fmt(assembly.totalArea)}㎡` : "")
        + (w ? `\n· 면적 가중 참고: 건폐율 ${w.bcr}% · 용적률 ${w.far}% (최소 용도지역 ${fmt(w.smallestZoneArea)}㎡)` : ""),
      law: "건축법 시행령 제3조 · 국토계획법 제84조, 시행령 제94조",
      note: assembly.notes.slice(2).join(" ") || "필지 인접성·1대지 인정·합필 가능성 별도 확인",
      status: "candidate",
      params: w?.eligibleForStatutoryThreshold ? { bcr: w.bcr, far: w.far } : undefined,
      sources: [ref(LAW.planningAct, "제84조")],
    });
  }

  const overlays = (review?.landUse ?? []).filter((l) => l.category !== "용도지역" && l.code !== "LT_C_UPISUQ161");
  // 자동 수집 조문(원문)에서 조건에 맞는 문장을 그대로 뽑는다 (수치가 든 문장 우선)
  const collectedOf = (rowId: string) => (review?.collected ?? []).filter((c) => c.rowId === rowId);
  const sentencesOf = (rowId: string, test: RegExp, max = 4) => {
    const out: Array<{ line: string; src: NonNullable<SiteReviewResult["collected"]>[number] }> = [];
    for (const c of collectedOf(rowId)) {
      for (const raw of c.text.replace(/\r/g, "").split(/\n+|(?<=[가-힣)][.。])\s+|(?=\s[①-⑳])|(?=\s\d{1,2}\.\s)|(?=\s[가나다라마바사아자차카타파하]\.\s)/)) {
        const line = raw.replace(/\s+/g, " ").trim();
        if (line.length >= 8 && line.length <= 260 && test.test(line) && !out.some((o) => o.line === line)) out.push({ line, src: c });
        if (out.length >= max) return out;
      }
    }
    return out;
  };
  if (overlays.length) {
    put({
      id: "site.overlay",
      content: overlays.map((o) => `· ${o.category}: ${o.name}`).join("\n"),
      law: "국토계획법 제37·38조",
      note: overlays.some((o) => o.name.includes("고도")) ? "고도지구: 최고높이 결정내용 확인" : "지구·구역별 행위제한 확인",
      status: "candidate",
      sources: [{ title: "VWorld 용도지구·구역 레이어", url: "https://www.vworld.kr", kind: "api" }],
    });
  }

  // ── 상위계획·다른 법령에 따른 지역·지구 (토지이용계획확인서 전체) ──
  const designations = review?.siteFacts?.designations ?? null;
  if (designations && designations.length) {
    put({
      id: "site.overlay",
      content: designations.map((d) => `· ${d.name}${d.conflict ? ` (${d.conflict})` : ""}`).join("\n"),
      law: "토지이용계획확인서 (토지이용규제 기본법 제10조)",
      note: "국토계획법 및 다른 법령에 따른 지역·지구 전체. 저촉·접합 표기는 필지 일부만 걸린 경우",
      status: "verified",
      sources: [{ title: "VWorld 토지이용계획 속성정보", url: "https://www.eum.go.kr/web/ar/lu/luLandDet.jsp", kind: "api" }],
    });
    const minor: Array<{ name: string; conflict: string | null; law: string }> = [];
    for (const m of classifyDesignations(designations)) {
      // 대지에 '접함'으로만 걸린 지정은 직접 적용 대상이 아니므로 참고 행으로 모은다 (접한 도로는 접도 조건 행).
      const applied = m.designations.filter((d) => d.conflict !== "접함");
      if (m.rule?.id === "urban-facility" && !applied.length) continue;
      if (!m.rule || !m.rule.scale || !applied.length) {
        for (const d of m.designations) minor.push({ name: d.name, conflict: d.conflict, law: m.rule ? m.rule.law.split(" · ")[0].replace(/\s*제\d.*$/, "") : "" });
        continue;
      }
      m.designations = applied;
      const names = m.designations.map((d) => d.name);
      const lawNames = m.rule.law.split(" · ").map((x) => x.replace(/\s*제\d.*$/, "").trim());
      const lawSources: SourceRef[] = lawNames.filter((n) => !/조례/.test(n)).map((n) => {
        const hit = review?.laws.find((l) => compact(l.name) === compact(n));
        return { title: n, url: hit?.link ?? lawUrl(n), effectiveDate: hit?.enforcementDate ?? undefined, kind: "law" as const };
      });
      const docs = (review?.webSearch?.results ?? []).filter((w) => names.some((n) => compact(w.title).includes(compact(n).replace(/구역$|지구$/, "")))).slice(0, 3)
        .map((w) => ({ title: w.title, url: w.url, excerpt: w.description, verbatim: false, kind: "plan" as const }));
      put({
        id: `zone.${m.rule.id}`,
        group: "상위계획·특별법",
        sub: names.slice(0, 2).join(", "),
        section: "planning",
        content: m.designations.map((d) => `· ${d.name}${d.conflict ? ` (${d.conflict})` : ""}`).join("\n") + `\n· 확인: ${m.rule.check}`,
        law: m.rule.law,
        note: "규모(용도·용적률·높이)에 직접 영향 가능 · 결정고시·계획 원문 확인 후 수치 입력",
        status: "candidate",
        sources: [...lawSources, ...docs],
        missing: m.rule.search ? `${m.rule.search} 원문` : undefined,
      });
    }
    if (minor.length) {
      put({
        id: "zone.minor", group: "상위계획·특별법", sub: "기타 지역·지구", section: "planning",
        content: minor.map((d) => `· ${d.name}${d.conflict ? ` (${d.conflict})` : ""}${d.law ? ` — ${d.law}` : ""}`).join("\n"),
        law: "토지이용계획확인서 · 각 근거 법령",
        note: "규모 영향 낮음 또는 대지 경계에 접함 · 절차(허가·심의·부담금) 해당 여부만 확인",
        status: "candidate", sources: [],
      });
    }
  }
  if (NEW_TOWN_HINT.test(place) && !(designations ?? []).some((d) => /노후계획도시|특별정비/.test(d.name))) {
    put({
      id: "zone.aging-hint", group: "상위계획·특별법", sub: "노후계획도시 해당 여부", section: "planning",
      content: "택지조성사업 완료 후 20년 이상 경과한 100만㎡ 이상 지역이면 노후계획도시 특별법 대상 가능 · 지자체 노후계획도시정비 기본계획 수립 여부 확인",
      law: "노후계획도시 정비 및 지원에 관한 특별법 제2조",
      note: "특별정비예정구역 지정 시 용적률 상향·통합재건축 특례 → 신축매입약정 일정·대상지 가치에 영향",
      status: "candidate",
      sources: [{ title: "노후계획도시 정비 및 지원에 관한 특별법", article: "제2조", url: lawUrl("노후계획도시 정비 및 지원에 관한 특별법", "제2조"), kind: "law" }],
      missing: "노후계획도시정비 기본계획 포함 여부",
    });
  }

  // ── 지구단위계획 ──
  const planDocs = review?.officialDocuments?.documents.filter((d) => d.kind === "district-plan") ?? [];
  if (districtPlanOf(review) || site.blockNo) {
    put({
      id: "plan.district",
      content: districtPlanOf(review)
        ? ((designations ?? []).find((d) => d.name.includes("지구단위계획"))?.name ?? "지구단위계획구역 레이어 검출") + (site.blockNo ? ` · 획지 ${site.blockNo} (검토자 지정)` : " · 획지번호 미확인")
        : `획지 ${site.blockNo} (검토자 지정)`,
      law: "국토계획법 제52조 · 결정조서·결정도·시행지침",
      note: site.blockNo
        ? "결정도·지적 중첩으로 획지 재확인. 허용용도·건폐율·용적률·높이·건축선·차량출입은 획지 기준 우선"
        : "구역 포함만으로 획지 기준을 적용하지 않음. 결정도에서 획지번호 확인 후 입력",
      status: site.blockNo ? "user" : "candidate",
      missing: site.blockNo ? undefined : "해당 필지의 획지번호",
      sources: planDocs.filter((d) => d.status === "analyzed").slice(0, 4).map((d) => ({
        title: d.title, noticeNo: d.gosiNo, effectiveDate: d.gosiDate ?? undefined,
        url: d.sourceUrl, excerpt: (d.text ?? d.preview).slice(0, 4000), verbatim: !!d.gosiNo, kind: "plan" as const,
      })),
    });
  }

  // ── 건축행위 가능 여부 ──
  const useArticle = findArticle(review, "도시계획 조례", ["용도지역안에서의 건축제한", "용도지역 안에서의 건축제한", "건축제한"]);
  // 용도지역 별표(조례): '건축할 수 없는 건축물' 목록에 공동주택·오피스텔이 있는지로 판정
  const useAnnex = (review?.collected ?? []).find((c) => c.rowId === "plan.use" && c.article.startsWith("별표") && zoneName && c.text.replace(/\s+/g, "").includes(zoneName.replace(/\s+/g, "")));
  // 별표 제목으로 판단: '건축할 수 있는 건축물'이면 목록에 있으면 허용, '건축할 수 없는 건축물'이면 목록에 있으면 제한
  const annexTitle = useAnnex ? (useAnnex.article + " " + useAnnex.text.slice(0, 120)).replace(/\s+/g, "") : "";
  const annexBan = useAnnex ? (/있는건축물/.test(annexTitle) ? false : /없는건축물/.test(annexTitle) ? true : null) : null;
  // 별표 본문 안에서만 찾는다 (다른 조문 문장이 먼저 잡혀 '없음'으로 오판하지 않게)
  const annexHit = (re: RegExp) => useAnnex ? useAnnex.text.replace(/\r/g, "").split(/\n+|(?=\s\d{1,2}\.\s)|(?=\s[가나다라마바사아자차카타파하]\.\s)/).map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => l.length >= 4 && re.test(l)).slice(0, 2).map((l) => l.slice(0, 200)) : [];
  const aptHit = annexHit(/공동주택/), offHit = annexHit(/업무시설|오피스텔/);
  const verdictOf = (hit: string[]) => annexBan === null ? undefined : annexBan ? (hit.length ? "conditional" as const : "allowed" as const) : hit.length ? "allowed" as const : "prohibited" as const;
  const commercial = zoneName ? (/유통상업/.test(zoneName) ? "dist" : /(중심|일반|근린)상업/.test(zoneName) ? "comm" : null) : null;
  // 국토계획법 시행령 별표(용도지역 건축제한)의 기본 판정: 조례 별표는 '조례로 추가 허용·제한'하는 목록이라 법령 허용 용도가 빠져 있다.
  type V = "allowed" | "conditional" | "prohibited";
  const aptBase: V | null = !zoneName ? null
    : /제2종전용|제2종일반|제3종일반|준주거/.test(zoneName) ? "allowed"
    : /제1종일반|자연녹지|생산녹지|계획관리/.test(zoneName) ? "conditional"
    : /제1종전용|전용공업|일반공업|보전녹지|보전관리|생산관리|농림|자연환경/.test(zoneName) ? "prohibited"
    : commercial === "comm" || /준공업/.test(zoneName) ? "conditional" : commercial === "dist" ? "prohibited" : null;
  const offBase: V | null = !zoneName ? null : commercial || /준주거|준공업|일반공업/.test(zoneName) ? "allowed"
    : /일반주거|계획관리/.test(zoneName) ? "conditional" : /전용|녹지|보전|생산관리|농림/.test(zoneName) ? "prohibited" : null;
  const offHitStrict = useAnnex && !commercial ? annexHit(/오피스텔/) : offHit;
  const offVerdict: V | undefined = offBase === "allowed" ? "allowed"
    : useAnnex ? (offHitStrict.length ? (annexBan ? "conditional" : "conditional") : (offBase ?? undefined)) : offBase ?? undefined;
  // 조례 별표의 오피스텔 조건(접도 폭·업무시설 바닥면적 합계) 판독 → 접도 폭 대조
  const offLim = useAnnex && !commercial && offVerdict === "conditional" ? officetelAnnexLimits(useAnnex.text) : null;
  const roadWidths = front?.roadEdges.length
    ? front.roadEdges.map((e) => e.roadWidth ?? NaN).filter((v) => Number.isFinite(v))
    : [...allRoads.map((r) => r.minWidth ?? NaN), roadSideMinWidth(land?.roadSide) ?? NaN].filter((v) => Number.isFinite(v));
  const maxRoad = roadWidths.length ? Math.max(...roadWidths) : null;
  let offFinal: V | undefined = offVerdict;
  let offCondLine = "";
  if (offLim) {
    const art = useAnnex!.article.split(" · ")[0];
    const roadOk = offLim.minRoad && maxRoad !== null ? maxRoad >= offLim.minRoad : null;
    const relaxOk = offLim.relaxRoad && maxRoad !== null ? maxRoad >= offLim.relaxRoad : null;
    if (roadOk === false && !relaxOk) offFinal = "prohibited";
    const best = front?.roadEdges.filter((e) => e.roadWidth).sort((a, b) => (b.roadWidth ?? 0) - (a.roadWidth ?? 0))[0];
    const roadNow = maxRoad !== null ? `${best?.roadName ?? "접한 도로"} 폭 약 ${maxRoad}m` : null;
    const parts = [
      offLim.minRoad ? `① 너비 ${offLim.minRoad}m 이상 도로에 접할 것 → ${roadNow ? `${roadNow} ${roadOk ? "충족 ✓" : `미달 ✗${offLim.relaxRoad && relaxOk ? ` (구청장이 지정·공고한 구역이면 ${offLim.relaxRoad}m까지 완화)` : ""}`}` : "접한 도로 폭 확인 필요"}` : "",
      offLim.maxFloorArea ? `${offLim.minRoad ? "②" : "①"} 오피스텔(업무시설) 면적 합계 ${fmt(offLim.maxFloorArea)}㎡ ${offLim.exclusive ? "미만" : "이하"}일 것 → 넘으면 오피스텔로 못 지음` : "",
    ].filter(Boolean);
    offCondLine = `· 오피스텔(업무시설): ${offFinal === "prohibited" ? "불가" : "조건부"} — ${parts.join(" / ")} (${useAnnex!.title} ${art})`;
  }
  const annexVerdict = aptBase || offFinal ? { useApartment: aptBase ?? undefined, useUrban: aptBase ?? undefined, useOfficetel: offFinal,
    ...(offLim?.minRoad ? { officetelMinRoad: offLim.minRoad } : {}), ...(offLim?.maxFloorArea && offFinal !== "prohibited" ? { officetelMaxFloorArea: offLim.maxFloorArea } : {}) } : null;
  const aptLimit = useAnnex ? annexHit(/(층수|층\s*이하|아파트를\s*제외|아파트\s*제외)/) : [];
  if (!commercial && aptBase) { aptHit.length = 0; aptHit.push(aptBase === "allowed" ? `국토계획법 시행령 별표: ${zoneName} 건축할 수 있는 건축물에 공동주택 포함${aptLimit[0] ? ` · 조례 단서: ${aptLimit[0].slice(0, 120)}` : ""}`
    : aptBase === "conditional" ? `국토계획법 시행령 별표: ${zoneName}은 공동주택 중 일부(아파트 제외·층수 제한 등)만 허용${aptLimit[0] ? ` · 조례: ${aptLimit[0].slice(0, 120)}` : ""}`
    : `국토계획법 시행령 별표: ${zoneName}에서 공동주택 건축 불가`); }
  if (commercial && !aptHit.length) aptHit.push(commercial === "comm"
    ? `국토계획법 시행령 별표: ${zoneName}은 공동주택(주거용 외 용도와 복합된 건축물 제외)을 도시·군계획조례로 금지할 수 있는 용도 → 주거복합 또는 조례 별표 확인`
    : `국토계획법 시행령 별표 11: 유통상업지역 안에서 건축할 수 없는 건축물에 공동주택 포함`);
  put({
    id: "plan.use",
    content: annexVerdict ? [
      // '건축할 수 없는 건축물'에 "공동주택(…복합된 것은 제외)"이 있으면: 공동주택만 짓는 건물은 불가, 주거복합은 가능
      annexBan && aptHit[0] && /복합된\s*것은\s*제외/.test(aptHit[0])
        ? `· 공동주택·도시형생활주택만으로 짓는 건물: 불가\n· 주거복합(공동주택 + 주거 외 용도)으로 지으면 가능 — ${useAnnex!.article.split(" · ")[0]}: ${aptHit[0].slice(0, 140)}`
        : `· 공동주택·도시형생활주택: ${annexVerdict.useApartment === "allowed" ? "허용" : annexVerdict.useApartment === "conditional" ? "조건부" : annexVerdict.useApartment === "prohibited" ? "불가" : "확인 필요"}${aptHit[0] ? ` — ${(() => { const m = aptHit[0].match(/공동주택\s*부분의\s*면적이\s*연면적의?\s*합계의\s*(\d+)\s*퍼센트\s*미만/); return m ? `주거 외 용도와 복합하고 공동주택 부분이 연면적의 ${m[1]}% 미만인 주상복합만 (비주거 ${100 - Number(m[1])}% 이상)` : shortLine(aptHit[0], 90); })()}` : ""}`,
      offCondLine || `· 오피스텔(업무시설): ${annexVerdict.useOfficetel === "allowed" ? "허용" : annexVerdict.useOfficetel === "conditional" ? "조건부(바닥면적·층수 제한 확인)" : annexVerdict.useOfficetel === "prohibited" ? "불가" : "확인 필요"}${offHitStrict[0] ? ` — ${offHitStrict[0].slice(0, 120)}` : ""}`,
    ].join("\n") : zone
      ? uses.map((u) => `· ${USE_SHORT[u]}: ${zone.zone} 건축제한 별표에서 허용 여부 확인`).join("\n")
      : "용도지역 확정 후 계획 용도별 허용 여부 확인",
    law: [cityPlan?.title ? `${cityPlan.title} 용도지역 건축제한 조항·별표` : "", zone ? `국토계획법 시행령 제71조 별표 ${zone.annex}` : ""].filter(Boolean).join(", "),
    note: useAnnex ? `검토요망: 국토계획법 시행령 별표 + ${useAnnex.title} ${useAnnex.article.split(" · ")[0]}로 자동 판정 · 별표 단서(층수·바닥면적 제한) 확인`
      : commercial ? "검토요망: 조례 별표 미확보 → 국토계획법 시행령 별표 기준으로 우선 판정 (주거복합 여부·조례 금지 여부 확인)" : "허용·조건부·불허를 행 편집에서 지정해야 규모검토에 반영됨",
    status: annexVerdict ? "verified" : useArticle || zone ? "candidate" : "missing",
    params: annexVerdict ? (Object.fromEntries(Object.entries(annexVerdict).filter(([, v]) => v)) as ReviewRow["params"]) : undefined,
    sources: [
      ...(zone ? [useRestrictionRef(zone)] : []),
      ...(useAnnex ? [{ title: useAnnex.title, article: useAnnex.article.split(" · ")[0], url: useAnnex.url, effectiveDate: useAnnex.effectiveDate ?? undefined, excerpt: useAnnex.text, verbatim: true, highlights: [...aptHit, ...offHit], kind: useAnnex.kind, ...(useAnnex.pdfUrl ? { pdfUrl: useAnnex.pdfUrl, page: [1] } : {}) }] : []),
      ...(useArticle ? [articleRef(useArticle, ["건축할 수 있는"])] : cityPlan ? [cityPlan] : []),
      ref("건축법 시행령", "별표 1", { annex: "별표 1" }),
    ],
    missing: "계획 용도별 허용 여부 판정",
  });

  // ── 건폐율 / 용적률 ──
  const bcrArticle = findArticle(review, "도시계획 조례", ["용도지역안에서의 건폐율", "용도지역 안에서의 건폐율", "용도지역에서의 건폐율", "용도지역의 건폐율", "용도지역별 건폐율"]);
  const farArticle = findArticle(review, "도시계획 조례", ["용도지역안에서의 용적률", "용도지역 안에서의 용적률", "용도지역에서의 용적률", "용도지역의 용적률", "용도지역별 용적률"]);
  const fromCollected = (label: string) => (review?.collected ?? []).filter((c) => c.topic === label)
    .map((c) => ({ sourceTitle: c.title, sourceUrl: c.url, topic: label, article: c.article, excerpt: c.text.slice(0, 270), fullText: c.text, verified: false as const }));
  const bcrPick = zoneName ? [bcrArticle, ...fromCollected("용도지역별 건폐율")].find((a) => a && zoneRatio(a, zoneName)) ?? bcrArticle : bcrArticle;
  const farPick = zoneName ? [farArticle, ...fromCollected("용도지역별 용적률")].find((a) => a && zoneRatio(a, zoneName)) ?? farArticle : farArticle;
  const bcr = zoneName ? zoneRatio(bcrPick ?? null, zoneName) : null;
  // 공동주택(LH 매입) 계획이면 조례의 공동주택 전용 용적률(예: 중심상업 공동주택 500%)을 우선
  const housingPlan = uses.some((u) => u === "apartment" || u === "urban");
  const far = zoneName ? zoneRatio(farPick ?? null, zoneName, { housing: housingPlan }) : null;
  const plansGovern = Boolean(districtPlanOf(review));
  const bcrfarStatus: RowStatus = bcr && far ? (plansGovern ? "candidate" : "verified") : bcr || far || zone ? "candidate" : "missing";
  put({
    id: "plan.bcrfar",
    content: bcr || far
      ? `건폐율 ${bcr ? bcr.value + "%" : `미추출 → 시행령 상한 ${zone?.bcr ?? "?"}%`} 이하\n용적률 ${far ? fmt(far.value) + "%" + (far.housing ? " (조례의 공동주택 기준)" : "") : `미추출 → 시행령 상한 ${zone ? fmt(zone.far) : "?"}%`} 이하`
      : zone ? `조례 수치 미추출 (국토계획법 시행령 상한: 건폐율 ${zone.bcr}%, 용적률 ${fmt(zone.far)}%)` : "용도지역 미확정",
    law: [bcrPick ? `${bcrPick.sourceTitle} ${bcrPick.article}` : "", farPick ? `${farPick.sourceTitle} ${farPick.article}` : ""].filter(Boolean).join(",\n")
      || "국토계획법 시행령 제84조·제85조 / 관할 도시계획 조례",
    note: plansGovern ? "지구단위계획구역: 획지별 기준 확인 전까지 조례 일반값은 계산에 쓰지 않음"
      : bcr && far ? "조례 원문 자동추출값 · 특별계획·완화 별도" : "조례 조문에서 수치를 입력하면 규모검토에 반영",
    status: bcrfarStatus,
    // 확정(원문 확인)은 조례 수치 둘 다 읽었을 때만. 후보 상태면 조례값(없으면 국토계획법 시행령 상한)을 규모검토 '검토요망' 계산용으로 둔다.
    params: bcr && far ? { bcr: bcr.value, far: far.value } : zone ? { bcr: bcr?.value ?? zone.bcr, far: far?.value ?? zone.far } : undefined,
    sources: [
      ...(bcrPick ? [articleRef(bcrPick, bcr ? [zoneName, bcr.match] : [zoneName])] : []),
      ...(farPick ? [articleRef(farPick, far ? [zoneName, far.match] : [zoneName])] : []),
      ...(!bcrPick && !farPick ? [ref(LAW.planningDecree, "제84조"), ref(LAW.planningDecree, "제85조")] : []),
    ],
    missing: bcr && far ? undefined : "관할 조례의 용도지역별 건폐율·용적률 조문",
  });

  // ── 공공임대 용적률 완화 ──
  const relaxFound = findArticle(review, "도시계획 조례", ["임대주택", "공공임대"]);
  // 조례 임대주택 완화가 주거·준주거지역(제1항 제1~6호 등)에만 적용되면 상업·공업지역 대상지는 미적용
  const relaxZoneOnly = (() => {
    const t = (relaxFound?.fullText ?? relaxFound?.excerpt ?? "").replace(/\s+/g, " ");
    const sent = t.split(/(?<=다\.)\s/).find((x) => /임대주택/.test(x)) ?? "";
    return /제1항제1호부터\s*제[1-6]호|주거지역에서/.test(sent) && /상업|공업|녹지/.test(zoneName);
  })();
  const relaxArticle = relaxZoneOnly ? undefined : relaxFound;
  const relaxSentence = relaxArticle ? (relaxArticle.fullText ?? relaxArticle.excerpt ?? "").replace(/\s+/g, " ").split(/(?<=다\.)\s/).find((x) => /임대/.test(x) && /(퍼센트|%|배)/.test(x)) : undefined;
  put({
    id: "plan.relax",
    content: relaxArticle
      ? `**조례 완화 조항 있음** — ${relaxSentence ? shortLine(relaxSentence, 110) : `${relaxArticle.sourceTitle} ${relaxArticle.article}`}\n매입약정(공공임대) 해당 여부 확인 전에는 계산에 넣지 않음`
      : review && cityPlan ? `**완화 미적용 — 기본 용적률로 산정**\n${relaxZoneOnly ? `${cityPlan.title}의 임대주택 용적률 완화(${relaxFound!.article.split(" · ")[0]})는 주거·준주거지역만 대상 — ${zoneName} 미적용` : `${cityPlan.title}에서 공공임대(매입임대) 용적률 완화 조항을 찾지 못함`}${districtPlanOf(review) ? " · 지구단위계획 시행지침 완화는 지구단위계획 행" : ""}`
      : "관할 도시계획 조례 미확보 → 완화 없이 기본 용적률로 산정",
    law: relaxArticle ? `${relaxArticle.sourceTitle} ${relaxArticle.article}` : "국토계획법 제78조 · 관할 도시계획 조례 · 공공주택 특별법",
    note: "완화 요건(매입임대 해당성·임대의무기간·공급비율) 확인 전 완화 용적률은 계산에 쓰지 않음",
    status: relaxArticle ? "candidate" : review && cityPlan ? "verified" : "missing",
    sources: relaxArticle ? [articleRef(relaxArticle, ["임대주택"])] : [ref(LAW.planningAct, "제78조"), ...(cityPlan ? [cityPlan] : [])],
    missing: relaxArticle || (review && cityPlan) ? undefined : "완화 상한 및 적용요건",
  });

  // ── 최고높이 ──
  const heightOverlay = overlays.find((o) => o.name.includes("고도"));
  const streetHeight = (review?.siteFacts?.designations ?? []).find((d) => /가로구역.*최고높이|최고고도/.test(d.name) && d.conflict !== "접함");
  put({
    id: "plan.height",
    content: heightOverlay ? `${heightOverlay.name} 지정 · 최고높이 결정내용 확인`
      : streetHeight ? `가로구역별 최고높이 제한지역(${streetHeight.conflict ?? "포함"}): 관할 시·군 고시 가로구역 높이 적용 (건축법 제60조)`
      : districtPlanOf(review) ? "지구단위계획 결정 최고높이 적용 (획지별 결정조서 확인)"
      : review ? (zone && !zone.sunlight
        ? `**높이 제한 없음** — 고도지구·가로구역 최고높이 지정 없음 · ${zone.zone}은 정북일조 사선도 없음 → 층수는 용적률·건폐율로 결정`
        : "**높이 제한 없음** — 고도지구·가로구역 최고높이 지정 없음 → 층수는 정북일조 사선·인동거리·용적률로 결정") : "대상지 조회 후 판단",
    law: "건축법 제60조, 도시관리계획" + (districtPlanOf(review) ? "·지구단위계획" : ""),
    note: heightOverlay || streetHeight || districtPlanOf(review) ? "검토요망: 결정 높이(m/층) 확인 전까지 규모검토 층수는 용적률·건폐율 기준 참고값" : review ? "최고높이 제한 없음 (토지이용계획 기준)" : "",
    status: heightOverlay || streetHeight || districtPlanOf(review) ? "candidate" : review ? "verified" : "missing",
    sources: [ref(LAW.buildingAct, "제60조")],
    missing: "최고높이·층수 제한 여부",
  });

  // ── 건축 일반 ──
  const sunArticle = findArticle(review, "건축 조례", ["일조", "정북"]);
  put({
    id: "bld.sunlight",
    content: zone?.sunlight ? SUNLIGHT_TEXT : zone ? `${zone.zone}: 정북일조 사선 비적용 (채광·인동거리는 별도)` : "용도지역 확정 후 판단",
    law: "건축법 제61조제1항, 시행령 제86조제1항" + (sunArticle ? `, ${sunArticle.sourceTitle} ${sunArticle.article}` : ""),
    note: zone?.sunlight ? "조례 강화 여부 확인" : zone ? "건축법 제61조제1항은 전용주거·일반주거지역에만 적용 — 해당 용도지역 아님" : "",
    status: zone ? (zone.sunlight ? "candidate" : "verified") : "missing",
    sources: [lawRef(review, LAW.buildingDecree, "제86조"), ...(sunArticle ? [articleRef(sunArticle, ["정북"])] : [])].map((s, i) => i === 0 ? { ...s, excerpt: zone?.sunlight ? SUNLIGHT_TEXT : undefined, highlights: SUNLIGHT_HIGHLIGHTS } : s),
  });
  // 채광창·인동거리 문장만 (정북일조 인접대지 이격·조경 산입 문장 제외)
  const spacingRe = /(채광|마주\s*보|인동|동일한\s*대지\s*안에서|건축물\s*각\s*부분\s*사이)[^.]{0,120}(높이의\s*\d(?:\.\d+)?\s*배|높이의\s*\d분의\s*\d|\d+(?:\.\d+)?\s*미터)\s*이상/;
  const spacingLines = [...sentencesOf("bld.spacing", spacingRe, 4), ...sentencesOf("bld.sunlight", spacingRe, 4)]
    .filter((x) => !/조경|온실|정북/.test(x.line))
    .sort((a, b) => Number(b.src.kind === "ordinance") - Number(a.src.kind === "ordinance")).slice(0, 4);
  put({
    id: "bld.spacing",
    content: spacingLines.length ? dedupeLoose(spacingLines.map((x) => spacingDigest(x.line))).map((l) => "· " + l).join("\n") : "공동주택 채광창 방향 이격 및 동간 인동거리: 조례로 정하는 거리 적용",
    law: "건축법 시행령 제86조제3항" + (spacingLines[0] ? `, ${[...new Set(spacingLines.map((x) => `${x.src.title} ${x.src.article.split(" · ")[0]}`))].join(", ")}` : sunArticle ? `, ${sunArticle.sourceTitle}` : ""),
    note: "배치계획 때 반영 · 개략 규모검토는 기준층 면적 비율로 반영",
    status: spacingLines.length ? "verified" : sunArticle ? "candidate" : "missing",
    sources: [lawRef(review, LAW.buildingDecree, "제86조"), ...[...new Map(spacingLines.map((x) => [x.src.title + x.src.article, x.src])).values()].map((c) => ({ title: c.title, article: c.article.split(" · ")[0], url: c.url, effectiveDate: c.effectiveDate ?? undefined, excerpt: c.text, verbatim: true, highlights: spacingLines.filter((x) => x.src === c).map((x) => x.line), kind: c.kind }))],
    missing: "조례상 인동거리 배수",
  });
  const setbackArticle = findArticle(review, "건축 조례", ["대지 안의 공지", "대지안의 공지"]);
  put({
    id: "bld.setback",
    content: "건축선 및 인접대지경계선으로부터 띄어야 하는 거리 (용도별)",
    law: "건축법 제58조, 시행령 제80조의2 별표 2" + (setbackArticle ? `, ${setbackArticle.sourceTitle} ${setbackArticle.article}` : ", 관할 건축조례"),
    note: "지구단위계획 건축한계선·건축지정선 별도",
    status: setbackArticle ? "candidate" : "missing",
    sources: [lawRef(review, LAW.buildingDecree, "제80조의2"), ...(setbackArticle ? [articleRef(setbackArticle, ["대지 안의 공지"])] : [])],
    missing: "조례 별표 이격거리",
  });
  const landscapeArticle = findArticle(review, "건축 조례", ["대지의 조경", "조경"]);
  // 조례 구간(연면적 2천㎡ 이상 15% 등) 우선. '2천제곱미터'처럼 천 단위 표기도 인식
  const landTiers = sentencesOf("bld.landscape", /(연면적|대지면적)[^.]{0,60}\d[\d,천백]*\s*(제곱미터|㎡)[^.]{0,80}\d+(?:\.\d+)?\s*(퍼센트|%)\s*이상/, 8)
    .filter((x) => !/산입|온실|옥상/.test(x.line))
    .sort((a, b) => Number(b.src.kind === "ordinance") - Number(a.src.kind === "ordinance")).slice(0, 4);
  // 조례 '1. 연면적 2,000제곱미터 이상인 건축물 : 대지면적의 15퍼센트 이상' 형식(문장 구분 없음)을 구간별로
  const landOrd = (review?.collected ?? []).filter((c) => c.rowId === "bld.landscape" && c.kind === "ordinance" && /조경/.test(c.article)).map((c) => c.text.replace(/\s+/g, " ")).find((t) => /대지면적의\s*\d+\s*퍼센트/.test(t));
  const ordTiers = landOrd ? [...landOrd.matchAll(/연면적[^:：]{0,80}?([\d,]+)\s*제곱미터\s*(이상|미만)(?:\s*([\d,]+)\s*제곱미터\s*(미만))?[^:：]{0,20}[:：]\s*대지면적의\s*(\d+(?:\.\d+)?)\s*퍼센트/g)]
    .map((m) => ({ label: m[3] ? `${m[1]}~${m[3]}㎡` : `${m[1]}㎡ ${m[2]}`, pct: Number(m[5]) })) : [];
  const landExempt = landOrd?.match(/(중심상업지역\s*또는\s*일반상업지역|상업지역)[^.]{0,20}대지면적\s*([\d,]+)\s*제곱미터\s*이하/);
  if (ordTiers.length >= 2) {
    landTiers.length = 0;
    landTiers.push({ line: `연면적 ${ordTiers.map((t) => `${t.label} → 대지면적의 ${t.pct}%`).join(" · ")}`, src: (review!.collected ?? []).find((c) => c.rowId === "bld.landscape" && c.kind === "ordinance" && /조경/.test(c.article))! } as never);
    if (landExempt) landTiers.push({ line: `${landExempt[1]} 대지 ${landExempt[2]}㎡ 이하는 조경 면제`, src: landTiers[0].src } as never);
  }
  const landPcts = ordTiers.length >= 2 ? ordTiers.map((t) => t.pct) : landTiers.map((x) => Number(x.line.match(/(\d+(?:\.\d+)?)\s*(?:퍼센트|%)\s*이상/)?.[1])).filter((v) => v > 0 && v <= 30);
  const landMax = landPcts.length ? Math.max(...landPcts) : undefined;
  put({
    id: "bld.landscape",
    content: ordTiers.length >= 2 ? landTiers.map((x, i) => i === 0 ? `**${x.line}**` : `· ${x.line}`).join("\n")
      : landTiers.length ? dedupeLoose(landTiers.map((x) => shortLine(x.line, 80))).map((l) => "· " + l).join("\n") : "대지면적 200㎡ 이상: 조례로 정하는 기준에 따른 조경",
    law: "건축법 제42조" + (landTiers[0] ? `, ${landTiers[0].src.title} ${landTiers[0].src.article.split(" · ")[0]}` : landscapeArticle ? `, ${landscapeArticle.sourceTitle} ${landscapeArticle.article}` : ", 관할 건축조례"),
    note: landTiers.length ? (landMax !== undefined ? `조례 원문 자동 추출 · 규모검토 조경면적은 최상위 구간 ${landMax}% 적용 (연면적에 따라 낮은 구간 가능)` : "조례 원문 자동 추출") : "조경 비율(%)을 입력하면 건축개요 조경면적에 반영",
    status: landTiers.length ? "verified" : landscapeArticle ? "candidate" : "missing",
    params: landMax !== undefined ? { landscapeRatio: landMax } : undefined,
    sources: [lawRef(review, LAW.buildingAct, "제42조"), ...(landscapeArticle ? [articleRef(landscapeArticle, ["조경"])] : [])],
    missing: "연면적 구간별 조경 비율",
  });
  const openZone = zoneName && OPEN_SPACE_ZONES.some((z) => zoneName.includes(z));
  const siteAreaNow = rows.get("site.area")?.params?.siteArea;
  const farNow = rows.get("plan.bcrfar")?.params?.far;
  const maxFloor = typeof siteAreaNow === "number" && typeof farNow === "number" ? siteAreaNow * farNow / 100 : null;
  put({
    id: "bld.openspace",
    content: openZone
      ? [maxFloor != null
          ? (maxFloor >= OPEN_SPACE_FLOOR_AREA
            ? `**오피스텔 안: 대상** — 용적률 ${farNow}% 다 쓰면 약 ${fmt(Math.round(maxFloor))}㎡ ≥ ${fmt(OPEN_SPACE_FLOOR_AREA)}㎡ (오피스텔 바닥면적 ${fmt(OPEN_SPACE_FLOOR_AREA)}㎡ 미만으로 계획하면 제외)`
            : `**대상 아님** — 용적률 ${farNow}% 다 써도 약 ${fmt(Math.round(maxFloor))}㎡ < ${fmt(OPEN_SPACE_FLOOR_AREA)}㎡`)
          : `업무시설(오피스텔) 바닥면적 합계 ${fmt(OPEN_SPACE_FLOOR_AREA)}㎡ 이상이면 대상`,
        (() => {
          const t = (review?.collected ?? []).filter((c) => /bld\.(openspace|setback|landscape)/.test(c.rowId) && c.kind === "ordinance" && /공개\s*공지/.test(c.article)).map((c) => c.text.replace(/\s+/g, " ")).find((x) => /대지면적의\s*\d+\s*퍼센트/.test(x)) ?? "";
          const r = t.match(/5\s*천\s*제곱미터\s*이상\s*1\s*만\s*제곱미터\s*미만\s*[:：]\s*대지면적의\s*(\d+(?:\.\d+)?)\s*퍼센트/) ?? t.match(/5,?000\s*제곱미터\s*이상[^:：]{0,30}[:：]\s*대지면적의\s*(\d+(?:\.\d+)?)\s*퍼센트/);
          const bonus = /\[?1\s*\+\s*공개공지\s*등?\s*면적\s*\/\s*대지면적\]?\s*[×x]\s*해당\s*지역\s*용적률/.test(t);
          return `공동주택·도생은 대상 용도 아님 · 대상이면 ${r ? `**대지면적의 ${r[1]}%** (바닥면적 5천~1만㎡, 조례)` : "대지면적의 10% 이하 범위에서 조례 비율"}${bonus ? " · 설치하면 용적률 (1 + 공개공지/대지면적)배까지 완화" : ""}`;
        })()].join("\n")
      : zone ? `${zone.zone}: 공개공지 대상 지역 아님` : "용도지역 확정 후 판단",
    law: "건축법 제43조, 시행령 제27조의2",
    note: "공동주택은 대상 용도 아님. 오피스텔 대안의 연면적으로 규모검토에서 자동 판정",
    status: zone ? "candidate" : "missing",
    sources: [lawRef(review, LAW.buildingDecree, "제27조의2")],
  });
  put({
    id: "bld.amenity",
    content: [...(site.business === "lh-purchase" ? [
        "**LH 공고: 경비실 50세대 이상 · 관리사무소 150세대 이상 (3인 이상 사무공간 + 종사자 휴게실)**",
        "**커뮤니티: 청년·신혼 유형 100세대 이상 의무 — 세대당 1.0㎡ 이상**, 지상 1층 원칙·지하 불가 (그 외 유형은 지역본부 협의)",
        "가이드라인 ’26.9: 근로자 휴게시설 6㎡ 이상(천장고 2.1m) · 권장 커뮤니티 아이돌봄 100㎡·작은도서관 100㎡·경로당 50㎡+세대당 0.1㎡",
      ] : []),
      "법정(사업계획승인 대상일 때만): 관리사무소 50세대 이상 10㎡ + 50세대 초과 세대당 0.05㎡ (100㎡까지) · 주민공동시설 100세대 이상 세대당 2.5㎡ · 상업지역 주상복합 건축허가 사업은 미적용"].join("\n"),
    law: "주택건설기준 등에 관한 규정 제28조, 제55조의2",
    note: "규모검토의 부대복리 면적은 계획 가정값 (세대당 ㎡)",
    status: "candidate",
    sources: [lawRef(review, LAW.housingStd, "제55조의2")],
  });
  put({
    id: "bld.safety",
    content: [`**승강기: 6층 이상·연면적 2천㎡ 이상이면 의무${site.business === "lh-purchase" ? " (LH는 4층 이상·고령자형이면 필수)" : ""}** · 5층 이상은 피난계단·특별피난계단 · 직통계단 2개소는 층 거실면적 기준`, ...sentencesOf("bld.safety", /승강기[^.]{0,80}(층|세대|대\s*이상)/, 2).map((x) => "· " + shortLine(x.line, 90))].join("\n"),
    law: "건축법 제49·64조, 피난·방화규칙, 소방시설법",
    note: "층수·연면적 확정 후 판정",
    status: "candidate",
    sources: [lawRef(review, LAW.buildingAct, "제64조"), lawRef(review, LAW.evacuation)],
  });
  put({
    id: "bld.access",
    content: "공동주택(세대수 기준)·업무시설 편의시설 설치 대상 및 장애인 전용주차구획",
    law: "장애인등편의법 시행령 별표 1·2",
    note: "",
    status: "candidate",
    sources: [lawRef(review, LAW.accessibility)],
  });

  // ── 추가 국가법령 (원문 핵심 문장 그대로) ──
  const lawRow = (id: string, re: RegExp, fallback: string, law: string, note: string, extra: Partial<ReviewRow> = {}, digest: (l: string) => string = (l) => shortLine(l, 100)) => {
    const lines = sentencesOf(id, re, 4);
    const src = collectedOf(id).filter((c) => c.kind === "law");
    put({
      id,
      content: lines.length ? (dedupeLoose(lines.map((x) => digest(x.line)).filter((l) => l.length >= 12 && !/^제\d+조(?:의\d+)?\(.*\)\s*(?:법|영)?\s*제?\d*.*대통령령으로\s*정하는/.test(l) && !/^(?:단지형\s*)?\S+\s+\S+\.$/.test(l))).map((l) => "· " + l).join("\n") || fallback) : fallback,
      law: src[0] ? [...new Set(src.map((c) => `${c.title} ${c.article.split(" · ")[0]}`))].join(", ") : law,
      note: lines.length ? note : `법령 원문 미확보 (국가법령정보센터 조회 후 자동 표시) · ${note}`,
      status: lines.length ? "verified" : "candidate",
      sources: src.map((c) => ({ title: c.title, article: c.article.split(" · ")[0], url: c.url, effectiveDate: c.effectiveDate ?? undefined, excerpt: c.text, verbatim: true, highlights: lines.filter((x) => x.src === c).map((x) => x.line), kind: "law" as const })),
      ...extra,
    });
  };
  lawRow("type.urban", /(주거전용면적|욕실|부엌|지하층|300세대|소형\s*주택|단지형)/, "도시형생활주택(소형주택·단지형 연립·다세대) 요건: 300세대 미만, 소형주택은 전용 60㎡ 이하·욕실·부엌·지하층 세대 미설치",
    "주택법 제2조제20호, 시행령 제10조", "도시형생활주택 대안은 이 요건을 충족해야 주차(제27조제1항제2호)·부대시설 완화 적용");
  const approvalRe = /(단독주택|공동주택|도시형\s*생활주택|소형\s*주택)[^.]{0,40}?\d+\s*(세대|호)/;
  const approvalLines = sentencesOf("type.approval", approvalRe, 4);
  const approvalN = Number(approvalLines.map((x) => x.line.match(/공동주택[^.]{0,20}?(\d+)\s*세대/)?.[1]).find(Boolean) ?? NaN);
  lawRow("type.approval", approvalRe, "공동주택 30세대(도시형생활주택 등 일부 50세대) 이상: 주택법 사업계획승인 대상",
    "주택법 제15조, 시행령 제27조", "규모검토 세대수가 기준 이상이면 사업계획승인(주택건설기준 전면 적용), 미만이면 건축허가",
    Number.isFinite(approvalN) ? { params: { approvalThreshold: approvalN } } : {});
  {
    // 결론을 먼저: 상업·준주거 주상복합은 주택법 시행령 제27조제4항제1호로 건축허가
    const r = rows.get("type.approval");
    const mixedOk = /상업|준주거/.test(zoneName) && !/유통/.test(zoneName);
    const head = !zoneName ? "**공동주택·도생 30세대 이상 → 사업계획승인**, 미만 → 건축허가 · 오피스텔은 건축허가"
      : mixedOk ? `**${zoneName}: 주상복합(주택 연면적 90% 미만·300세대 미만) → 건축허가** (주택법 시행령 제27조제4항제1호) · 주택 90% 이상이면 30세대 이상 사업계획승인 · 오피스텔은 건축허가`
      : `**${zoneName}: 공동주택·도생 30세대 이상 → 사업계획승인**, 미만 → 건축허가 · 오피스텔은 건축허가`;
    if (r) rows.set("type.approval", { ...r, content: `${head}\n${r.content}`, law: mixedOk && !/제27조제4항/.test(r.law) ? `${r.law}, 주택법 시행령 제27조제4항` : r.law });
  }
  lawRow("bld.noise", /(데시벨|dB|소음)/, "공동주택 소음: 실외소음도 65데시벨 미만 확보 (도로·철도변 방음시설·이격)",
    "주택건설기준 등에 관한 규정 제9조", "사업계획승인 대상(공동주택)일 때 적용 · 대로·철도 인접 시 소음 측정·저감계획", {},
    (l) => /65\s*데시벨/.test(l) ? "실외소음도 65dB 미만 (넘으면 방음벽 등 방음시설)" : /45\s*데시벨|다만[^.]*도시지역/.test(l) ? "도시지역 예외: 창호 닫고 실내소음도 45dB 이하 등 충족 시 실외 기준 미적용" : shortLine(l, 90));
  lawRow("bld.green", /(제로에너지|에너지효율|인증)[^.]{0,120}(세대|연면적|공동주택|건축물)/, "에너지효율등급·제로에너지건축물 인증 의무 대상 여부 (공공 건축·공동주택 규모별)",
    "녹색건축물 조성 지원법 제17조, 시행령 제11조의3", "LH 매입 공공임대는 공공부문 인증 의무 해당 여부와 LH 공고 인증 요건(ZEB 등급) 함께 확인");

  // ── 주차 ──
  const mechArticle = findArticle(review, "주차장", ["기계식"]);
  const mechLines = sentencesOf("park.mech.ord", /기계식[^.]{0,80}(설치할\s*수\s*없|설치하여서는|제한|이하로|미만인\s*경우|이상인\s*경우에만)/, 4)
    .filter((x) => !/철거|융자|보조|안전도|검사|관리인/.test(x.line));
  const parkingOrds = (review?.ordinances ?? []).filter((o) => /주차장/.test(o.name) && o.retrievalStatus === "full-text").map((o) => o.name);
  put({
    id: "park.mech.ord",
    content: (() => {
      const t = collectedOf("park.mech.ord").filter((c) => c.kind === "ordinance").map((c) => c.text.replace(/\s+/g, " ")).join(" ");
      const minN = t.match(/(\d+)\s*대\s*미만의\s*기계식\s*주차장은\s*설치할\s*수\s*없/);
      const pct = t.match(/총\s*주차대수의\s*(\d+)\s*퍼센트\s*이하/);
      const isComm = /상업/.test(zoneName);
      const commAll = isComm && /상업지역[^.]{0,30}(?:[:：]|에서)?\s*모든\s*시설물/.test(t);
      const parts = [commAll ? "상업지역: 모든 시설물 기계식 가능" : "", pct ? `총 주차대수의 ${pct[1]}% 이하` : /전부\s*또는\s*일부를\s*기계식/.test(t) ? "법정대수 전부 기계식 가능" : "", minN ? `**${minN[1]}대 미만 기계식은 설치 불가**` : ""].filter(Boolean);
      return parts.length >= 2 ? `**조례:** ${parts.join(" · ")}` : null;
    })() ?? (mechLines.length ? dedupeLoose(mechLines.map((x) => shortLine(x.line, 90))).map((l) => "· " + l).join("\n")
      : parkingOrds.length ? "**조례 제한 없음** → 주차장법 시행규칙 제16조의2 기준만 적용" : "기계식 설치 가능 용도·지역, 총 주차대수 대비 허용비율, 최소 설치대수 확인"),
    law: (mechArticle ? `${mechArticle.sourceTitle} ${mechArticle.article}` : cityParking?.title ?? "관할 주차장 조례") + ", 주차장법 시행규칙 제16조의2",
    note: mechLines.length ? "검토요망: 규모검토 반영은 행에서 허용/조건부/불가 지정" : parkingOrds.length ? `확인한 조례: ${parkingOrds.join(", ")}` : "조례 허용 여부와 LH 인수 여부는 별도 판정",
    status: mechLines.length || parkingOrds.length ? "verified" : mechArticle ? "candidate" : "missing",
    sources: [...(mechArticle ? [articleRef(mechArticle, ["기계식"])] : cityParking ? [cityParking] : []),
      ...(collectedOf("park.mech.ord").filter((c) => c.kind === "law").map((c) => ({ title: c.title, article: c.article.split(" · ")[0], url: c.url, effectiveDate: c.effectiveDate ?? undefined, excerpt: c.text, verbatim: true, highlights: sentencesOf("park.mech.ord", /(진입로|전면공지|방향전환|대수|높이)/, 3).filter((x) => x.src === c).map((x) => x.line), kind: "law" as const }))),
      lawRef(review, LAW.parkingRule)],
    missing: "조례상 기계식 허용 여부·비율·최소대수",
  });
  const parkingArticle = findArticle(review, "주차장", ["부설주차장의 설치기준", "부설주차장 설치기준", "주차대수"]);
  put({
    id: "park.ordinance",
    content: (review?.collected ?? []).some((c) => c.rowId === "park.ordinance" && c.article.startsWith("별표"))
      ? "용도별 부설주차장 설치기준 (조례 별표 원문 확보 · 주거용도는 아래 행에 자동 반영)"
      : "용도별 부설주차장 설치기준 (조례 별표)",
    law: parkingArticle ? `${parkingArticle.sourceTitle} ${parkingArticle.article}` : (cityParking?.title ?? "관할 주차장 조례") + " 별표",
    note: (review?.collected ?? []).some((c) => c.rowId === "park.ordinance" && c.article.startsWith("별표")) ? "비주거 용도 혼합 시 별표 시설면적 기준으로 합산" : "아래 용도별 행에 대/세대 수치를 입력하면 규모검토에 반영",
    status: parkingArticle ? ((review?.collected ?? []).some((c) => c.rowId === "park.ordinance" && c.article.startsWith("별표")) ? "verified" : "candidate") : "missing",
    sources: parkingArticle ? [articleRef(parkingArticle, ["주차"])] : cityParking ? [cityParking] : [ref("주차장법 시행령", "별표 1")],
  });
  // 조례 별표(부설주차장 설치기준) 원문에서 용도별 기준 자동 판독
  const parkingAnnexes = (review?.collected ?? []).filter((c) => c.rowId === "park.ordinance" && c.article.startsWith("별표"));
  const annexRule = (use: UseKind): { rule: ParkingRule; annex: (typeof parkingAnnexes)[number] } | null => {
    for (const annex of parkingAnnexes) {
      const rules = extractParkingRules(annex.text);
      const rule = rules.find((r) => r.use === use && r.tiers) ?? rules.find((r) => r.use === use)
        ?? (use === "urban" ? rules.find((r) => r.use === "apartment" && /도시형\s*생활주택/.test(r.quote)) : undefined);
      if (rule) return { rule, annex };
    }
    return null;
  };
  const parkRow = (id: string, use: UseKind, text: string) => {
    const word = use === "officetel" ? "호" : "세대";
    const found = annexRule(use);
    const tierKey = use === "apartment" ? "parkingApartmentTiers" : use === "urban" ? "parkingUrbanTiers" : "parkingOfficetelTiers";
    // 「주택건설기준」 제27조제1항제2호 원문(국가법령정보센터 수집본)에서 소형주택 기준 수치를 읽는다. 못 읽으면 현행 조문값.
    const std27 = (review?.collected ?? []).find((c) => /주택건설기준/.test(c.title) && /제27조/.test(c.article));
    const m27 = std27?.text.replace(/\s+/g, " ").match(/소형\s*주택은[^.]*?주차대수가\s*(\d(?:\.\d+)?)대\s*\(세대당\s*전용면적이\s*(\d+)\s*제곱미터\s*미만인\s*경우에는\s*(\d(?:\.\d+)?)대\)[^.]*\./);
    const smallStd = { base: m27 ? Number(m27[1]) : 0.6, under: m27 ? Number(m27[2]) : 30, low: m27 ? Number(m27[3]) : 0.5, quote: m27?.[0] ?? null };
    const urbanNoRule = use === "urban" && (parkingAnnexes.length > 0 || !!std27) && (!found || (found.rule.use !== "urban" && !/도시형\s*생활주택/.test(found.rule.quote)));
    // 도시형생활주택(소형주택): 조례 별표가 도시형생활주택을 「주택건설기준」 제27조로 돌리거나 따로 정하지 않으면
    // 제27조제1항제2호(세대당 0.6대, 전용 30㎡ 미만 0.5대)를 적용한다. 단지형 연립·다세대는 공동주택 조례 구간.
    if (urbanNoRule || (use === "urban" && found && /도시형\s*생활주택[^.]{0,60}주택건설기준[^.]{0,30}제27조/.test(found.rule.quote))) {
      const annex = found?.annex ?? parkingAnnexes[0];
      return put({
        id,
        content: `소형주택(도시형생활주택): 전용 ${smallStd.under}㎡ 미만 세대당 ${smallStd.low}대 이상 · 그 외(60㎡ 이하) 세대당 ${smallStd.base}대 이상\n단지형 연립·다세대는 공동주택 조례 기준 적용`,
        law: "주택건설기준 등에 관한 규정 제27조제1항제2호" + (annex ? ` · ${annex.title} ${annex.article.split(" · ")[0]}` : " · 주차장법 시행령 별표 1 제5호"),
        note: `검토요망: ${urbanNoRule ? "조례 별표에 도시형생활주택 항목 없음 → 주차장법 시행령 별표1 제5호에 따라" : "조례 별표 단서(도시형생활주택은 「주택건설기준」 제27조)에 따라"} 「주택건설기준」 제27조제1항제2호 소형주택 기준 적용${m27 ? " (법령 원문에서 수치 확인)" : ""} · 같은 호 단서의 조례 강화·완화 여부 확인`,
        status: "verified",
        params: { parkingUrbanTiers: [{ maxArea: smallStd.under, strict: true, ratio: smallStd.low }, { maxArea: 60, ratio: smallStd.base }] },
        sources: [
          { ...lawRef(review, LAW.housingStd, "제27조"), url: std27?.url, excerpt: smallStd.quote ?? "2. 소형 주택은 제1호에도 불구하고 세대당 주차대수가 0.6대(세대당 전용면적이 30제곱미터 미만인 경우에는 0.5대) 이상이 되도록 주차장을 설치해야 한다.", verbatim: true, highlights: [smallStd.quote ?? "세대당 주차대수가 0.6대(세대당 전용면적이 30제곱미터 미만인 경우에는 0.5대) 이상"] },
          ...(annex ? [{ title: annex.title, article: annex.article.split(" · ")[0], effectiveDate: annex.effectiveDate ?? undefined, url: annex.url, excerpt: found?.rule.quote ?? annex.text.slice(0, 600), verbatim: true, highlights: [found?.rule.quote.match(/다만[^.]*도시형\s*생활주택[^.]*/)?.[0] ?? ""].filter(Boolean), kind: "ordinance" as const }] : []),
        ],
      });
    }
    // 조례가 「주택건설기준」 제27조로만 정하거나 공동주택·오피스텔 항목을 못 읽으면 제27조제1항 원문의 세대당 최소대수를 적용한다.
    if (use !== "urban" && (!found || !found.rule.tiers?.length) && std27) {
      const t = std27.text.replace(/\s+/g, " ");
      const mm = t.match(/세대당\s*주차대수가\s*(\d(?:\.\d+)?)대\s*\(세대당\s*전용면적이\s*(\d+)\s*제곱미터\s*이하인\s*경우에는\s*(\d(?:\.\d+)?)대\)/);
      const ordMin = found?.rule.quote.match(/세대당\s*(\d(?:\.\d+)?)대\s*(?:에\s*미달|이상)/);
      if (mm) {
        const base = Number(mm[1]), area = Number(mm[2]), low = Number(mm[3]);
        const ordBase = ordMin ? Number(ordMin[1]) : null;
        const tiers = ordBase && ordBase >= base ? [{ ratio: ordBase }] : [{ maxArea: area, ratio: low }, { ratio: base }];
        return put({
          id,
          content: (ordBase && ordBase >= base ? `${word}당 ${ordBase}대 이상 (조례: 제27조 산정 대수가 미달하면 ${word}당 ${ordBase}대)` : `전용 ${area}㎡ 이하 ${word}당 ${low}대 이상 · 그 외 ${word}당 ${base}대 이상`)
            + `\n「주택건설기준 등에 관한 규정」 제27조제1항 표(전용면적 합계 기준) 산정치가 더 크면 그 값`,
          law: "주택건설기준 등에 관한 규정 제27조제1항" + (found ? ` · ${found.annex.title} ${found.annex.article.split(" · ")[0]}` : " · 주차장법 시행령 별표 1 제5호"),
          note: `검토요망: ${found ? "조례 별표가 「주택건설기준」 제27조로 정함" : "조례 별표에서 해당 용도 항목을 읽지 못함"} → 제27조 원문의 세대당 최소대수로 우선 반영 · 제27조 표(면적당 대수)는 중대형 세대에서 더 클 수 있음`,
          status: "verified",
          params: { [tierKey]: tiers },
          sources: [
            { ...lawRef(review, LAW.housingStd, "제27조"), url: std27.url, excerpt: std27.text, verbatim: true, highlights: [mm[0]] },
            ...(found ? [{ title: found.annex.title, article: found.annex.article.split(" · ")[0], effectiveDate: found.annex.effectiveDate ?? undefined, url: found.annex.url, excerpt: found.rule.quote, verbatim: true, highlights: [], kind: "ordinance" as const }] : []),
          ],
        });
      }
    }
    if (found) {
      const { rule, annex } = found;
      const nums = (rule.tiers ?? []).flatMap((t) => [...(t.ratio ? [`${t.ratio}대`] : []), ...(t.sqmPerStall ? [`${t.sqmPerStall}㎡당`] : []), ...(t.maxArea !== undefined ? [`${t.maxArea}제곱미터`, `${t.maxArea}㎡`] : [])]);
      return put({
        id,
        content: (rule.tiers ? describeTiers(rule.tiers, word) : `조례 별표 원문: ${rule.quote.slice(0, 200)}${rule.quote.length > 200 ? "…" : ""}`)
          + (rule.refHousingStd27 ? `\n「주택건설기준 등에 관한 규정」 제27조 산정 대수와 비교해 큰 값 적용` : ""),
        law: `${annex.title} ${annex.article.split(" · ")[0]}` + (rule.refHousingStd27 ? " · 주택건설기준 등에 관한 규정 제27조" : ""),
        note: rule.tiers ? `별표 원문에서 자동 판독 · 규모검토에서 타입별 전용면적으로 법정대수 산정` : "별표 문구에서 수치를 판독하지 못해 원문 인용만 · 대수는 직접 입력",
        status: rule.tiers ? "verified" : "candidate",
        params: rule.tiers ? { [tierKey]: rule.tiers } : undefined,
        sources: [
          { title: annex.title, article: annex.article.split(" · ")[0], effectiveDate: annex.effectiveDate ?? undefined, url: annex.url, excerpt: rule.quote, verbatim: true, highlights: nums, kind: "ordinance" },
          ...(rule.refHousingStd27 ? [lawRef(review, LAW.housingStd, "제27조")] : []),
        ],
      });
    }
    return put({
      id, content: text,
      law: (cityParking?.title ?? "관할 주차장 조례") + " 별표 · 주택건설기준 등에 관한 규정 제27조",
      note: parkingAnnexes.length ? `별표는 확보했지만 ${USE_SHORT[use]} 항목을 찾지 못함 · 대/${word} 직접 입력` : `조례 별표 미확보 · 대/${word} 직접 입력`,
      status: "missing",
      sources: [lawRef(review, LAW.housingStd, "제27조")],
      missing: `${word}당 법정 최소대수`,
    });
  };
  if (uses.includes("apartment") || !site.uses.length) parkRow("park.apartment", "apartment", "조례상 전용면적 기준 및 세대당 최소대수 적용");
  // 도생은 공동주택의 한 형태라 공동주택을 검토하면 함께 표시 (LH 소형 매입은 대부분 도생)
  if (uses.includes("urban") || uses.includes("apartment") || !site.uses.length) parkRow("park.urban", "urban", "도시형생활주택 전용면적별 기준 (조례 별표)");
  if (uses.includes("officetel") || !site.uses.length) parkRow("park.officetel", "officetel", "오피스텔 호실 전용면적 기준 (조례 별표)");

  // ── LH ──
  const lh = site.business === "lh-purchase";
  const notice = review?.lhNotice ?? null;
  const rules = notice?.rules ?? null;
  const noticeSource: SourceRef | null = notice ? { title: notice.title, url: notice.pdfUrl ?? notice.url, noticeNo: notice.id, effectiveDate: notice.publishedAt, kind: "lh" } : null;
  // 개통 예정역: 현행 판정과 구분. '개통 예정역 포함'을 켜면 예정역 거리로도 판정한다(LH 인정 여부는 지역본부 확인).
  // 판정은 저장된 거리로 다시 계산 (500m 충족 · 550m까지 경계=검토요망)
  const v5 = (d?: number | null) => d == null ? null : d <= 500 ? "within" as const : d <= 550 ? "borderline" as const : "outside" as const;
  const tr = review?.transit ?? null;
  const nowList = tr ? [v5(tr.station?.distance), v5(tr.university?.distance)].filter((x): x is NonNullable<typeof x> => !!x) : [];
  const transitNow = !tr ? undefined : nowList.includes("within") ? "within" : nowList.includes("borderline") ? "borderline" : nowList.length ? "outside" : tr.verdict;
  const plannedRaw = (tr?.planned ?? [])[0] ?? null;
  const plannedNear = plannedRaw ? { ...plannedRaw, verdict: v5(plannedRaw.distance)! } : null;
  const plannedLabel = plannedNear ? `개통예정 ${plannedNear.name}(${plannedNear.line} · ${plannedNear.openingSummary}) 기준점까지 직선 ${plannedNear.distance}m` : "";
  const usePlanned = site.countPlannedStations !== false && !!plannedNear && plannedNear.verdict !== "outside" && transitNow !== "within";
  const transitEff = usePlanned && (transitNow !== "borderline" || plannedNear!.verdict === "within") ? plannedNear!.verdict : transitNow;
  const transitBasis = usePlanned && transitEff === plannedNear!.verdict && transitNow !== transitEff ? `${plannedLabel} (개통 예정역 기준 · 공고문에 예정역 인정 여부 명시 없음 → LH 지역본부 확인)` : review?.transit?.basis ?? "";
  const plannedHint = !usePlanned && plannedNear && plannedNear.verdict !== "outside" && transitNow !== "within"
    ? ` · 참고: ${plannedLabel} → 개통 후(또는 LH가 예정역 인정 시) 역세권 해당 가능, '개통 예정역 포함' 선택 시 재판정` : "";
  const plannedSources: SourceRef[] = plannedNear ? plannedNear.timeline.filter((t) => t.official).map((t) => ({ title: t.source, url: t.url, page: t.page, excerpt: t.value, verbatim: false, kind: "plan" as const })) : [];
  put({
    id: "park.lh03",
    content: (() => {
      const st = tr?.station?.distance, un = tr?.university?.distance;
      const dist = [st != null ? `${tr!.station!.name} ${st}m` : "", un != null ? `${tr!.university!.name} ${un}m` : ""].filter(Boolean).join("·");
      const youthOk = site.transitWithin500m || transitEff === "within";
      const head = !tr && !site.transitWithin500m ? "**고령자형은 입지 무관 0.3대/세대 · 청년형은 역 출구·대학 교문 500m 이내만** (입지 미조회)"
        : youthOk ? `**청년형·고령자형 모두 0.3대/세대 가능** (전용 30㎡ 미만${dist ? ` · ${dist}` : ""})`
        : `**고령자형만 0.3대/세대** (전용 29~30㎡ 미만·승강기 필수) · **청년형 불가** — ${dist || "역·대학"} (500m 밖)`;
      const share = st != null && st <= 1000 ? ` → ${tr!.station!.name} ${st}m${st > 950 ? "(1km 경계: 실측 확인)" : ""}로 거리 요건 해당` : st != null ? ` → ${tr!.station!.name} ${st}m로 거리 요건 미충족` : "";
      return [head,
        "도생·공동주택·주거용 오피스텔 모두 LH 심의 대상 — 단 시행령 제37조제4항 문구가 '주택'이라 오피스텔은 허가권자(시·군·구) 적용 여부 사전 확인 (LH 공고: 지자체별로 적용 안 될 수 있음)",
        `카셰어링 특례: 도생 + 역 등 반경 1km 이내면 승용차공동이용 전용 구획 **매도신청 건당 1대만** 3.5대로 인정 (실제 절감 2~3대 · 같은 항 후단, 공고 p.24)${share}`,
        "절차: LH 선정심의(완화 도면) → 조건부 약정 → 매입약정증명서 → 인허가 · 미매도 시 원상복구·위약금"].join("\n");
    })(),
    law: "공공주택 특별법 시행령 제37조제4항" + (notice ? ` · ${notice.title}${pageLabel((notice.extractedCriteria ?? []).filter((c) => /0[.]3\s*대/.test(c.quote)).map((c) => c.page))}` : " · LH 지역본부 공고"),
    note: !lh ? "LH 매입약정 사업 아님"
      : site.transitWithin500m && !usePlanned ? (transitNow === "within" ? `입지 자동 확인: ${transitBasis}` : "검토자: 역세권 500m 입지 확인")
      : review?.transit ? (transitEff === "within" ? `${usePlanned ? "조건부 충족" : "입지 자동 확인"}: ${transitBasis}`
        : transitEff === "borderline" ? `청년형 미적용(역세권 500m 초과) · 고령자형은 가능 · ${transitBasis.split(" · ")[0]}`
        : transitEff === "outside" ? `불가(청년형): 역 출구·대학 교문 500m 밖 · 고령자형은 입지 무관 · ${transitBasis}${plannedHint}`
        : "입지 자동 판정 실패 · 직접 확인")
      : "역세권 입지 미확인",
    // 현행 공고문에서 0.3대 문구(쪽)를 확인했으면 원문 확인으로 올려 규모검토 0.3대 시나리오에 반영
    status: lh ? (notice?.isCurrent && (notice.extractedCriteria ?? []).some((c) => /0[.]3\s*대/.test(c.quote)) ? "verified" : "candidate") : "missing",
    params: lh ? { lhParking03: "conditional", lhParking03MaxArea: rules?.parking03MaxArea ?? 30, ...(transitEff ? { transitReview: transitEff === "within" ? "within" as const : transitEff === "borderline" ? "review" as const : "outside" as const } : {}) } : undefined,
    sources: [lawRef(review, LAW.publicHousingDecree, "제37조"), ...(noticeSource ? [{ ...noticeSource, page: [...new Set((notice?.extractedCriteria ?? []).filter((c) => /0[.]3\s*대/.test(c.quote) && c.page).map((c) => c.page!))] }] : []), ...plannedSources],
  });
  // 검증 규칙이 없으면 공고문 PDF 추출 문구에서 기계식 허용요건·비율을 직접 읽는다.
  // 대상요건 (3) 주택유형 항목은 '기계식' 단어 없이 다음 줄로 넘어가는 경우가 있어 함께 넘긴다
  const mechQuotes = (notice?.extractedCriteria ?? []).map((c) => c.quote).filter((q) => /기계식/.test(q) || /\(3\)\s*주거용\s*오피스텔\s*또는\s*도시형/.test(q));
  const mech = !rules && mechQuotes.length ? extractLhMechRule(mechQuotes) : null;
  // LH 기계식 허용요건에 '역세권 500m'가 있으면 입지 판정 결과로 바로 가른다(3가지 요건 모두 충족해야 허용).
  const mechNeedsTransit = !!mech?.requirement && /역세권|500\s*m/.test(mech.requirement);
  const mechTransitFail = lh && mechNeedsTransit && !site.transitWithin500m && transitEff === "outside";
  put({
    id: "park.mech.lh",
    content: mech?.excluded
      ? `매입제외: "${mech.excludedQuote}" (공고 '매입제외 주택' 항목)\n→ 기계식주차를 계획하면 LH 매입 대상에서 제외 · 전량 자주식으로 계획`
      : rules
      ? `역세권 청년·신혼형 오피스텔 및 도시형생활주택은 총 주차대수의 ${rules.mechanicalMaxPercent}% 이하 계획\n0.3대 완화를 받을 시 기계식주차 설치 지양`
      : mech ? (() => {
        const all = [mech.requirement ?? "", ...mechQuotes].join(" ");
        const req = [/역세권|500\s*m/.test(all) ? "역세권(역 출구 500m 이내)" : "", /청년|신혼/.test(all) ? "청년·신혼형" : "", /오피스텔|도시형/.test(all) ? "도생·주거용 오피스텔" : ""].filter(Boolean);
        const ratio = mech.maxPercent ? `총 주차대수의 ${mech.maxPercent}% 이하${/20\s*대\s*미만/.test(all) ? " · 150세대 미만은 기계식 20대 미만 우대" : ""}` : "";
        return [req.length ? `허용 요건: ${req.join(" + ")}${req.length > 1 ? " (모두 충족)" : ""}` : "", ratio ? `비율: ${ratio}` : ""].filter(Boolean).join("\n") || shortLine(mech.requirement ?? mech.ratioText ?? "", 90);
      })()
      : notice ? "공고문에서 기계식주차 인수기준 문구를 찾지 못함 · 공고문 확인" : "관할 LH 지역본부 공고 미확인",
    law: notice ? notice.title + pageLabel((notice.extractedCriteria ?? []).filter((c) => /기계식/.test(c.quote)).map((c) => c.page)) : "LH 지역본부 신축매입약정 공고",
    note: mech?.excluded ? "지역본부 공고가 기계식주차 주택을 매입제외로 규정 · 조례상 기계식 허용 여부와 무관"
      : mechTransitFail ? `불가: 역세권 500m 요건 미충족 → LH 인수 기준상 기계식 불가(전량 자주식) · ${transitBasis}${plannedHint}`
      : mechNeedsTransit && transitEff === "borderline" ? `역세권 500m 초과 → 기계식 미적용(전량 자주식) · ${transitBasis.split(" · ")[0]}`
      : mechNeedsTransit && (transitEff === "within" || site.transitWithin500m) ? `역세권 요건 ${usePlanned ? "조건부 충족(개통 예정역)" : "충족"}${transitEff === "within" ? ` (${transitBasis})` : ""} · 공급유형·주택유형 요건 함께 충족 필요`
      : mech ? "공고문 PDF에서 자동 추출 · 지자체 조례 기준과 LH 인수 기준 중 엄격한 값 적용" : "지자체 조례 기준과 LH 인수 기준 중 엄격한 값을 적용",
    status: (rules || mech?.maxPercent || mech?.excluded) && notice?.isCurrent ? "verified" : notice ? "candidate" : "missing",
    params: mech?.excluded ? { lhMechApartment: "prohibited", lhMechUrban: "prohibited", lhMechOfficetel: "prohibited" }
      : mechTransitFail ? { lhMechApartment: "prohibited", lhMechUrban: "prohibited", lhMechOfficetel: "prohibited" }
      : rules ? { lhMechApartment: "prohibited", lhMechUrban: "conditional", lhMechOfficetel: "conditional", lhMechMaxPercent: rules.mechanicalMaxPercent }
      : mech?.maxPercent ? { ...(mech.apartmentExcluded ? { lhMechApartment: "prohibited" as const } : {}), lhMechUrban: "conditional", lhMechOfficetel: "conditional", lhMechMaxPercent: mech.maxPercent, ...(mechNeedsTransit ? { lhMechNeedsTransit: 1 } : {}) } : undefined,
    sources: noticeSource ? [{ ...noticeSource, ...(mech ? {
      excerpt: [mech.excludedQuote, mech.requirement, mech.ratioText].filter(Boolean).join(" / "), verbatim: true,
      page: [...new Set((notice?.extractedCriteria ?? []).filter((c) => /기계식/.test(c.quote) && c.page).map((c) => c.page!))],
      highlights: [mech.excludedQuote, mech.requirement, mech.ratioText?.match(/총\s*주차대수의\s*\d+\s*%\s*이하로\s*계획/)?.[0]].filter((x): x is string => !!x),
    } : {}) }] : [],
    missing: rules || mech?.maxPercent || mech?.excluded ? undefined : "공고문 기계식 인수기준 조항",
  });
  put({
    id: "lh.notice",
    content: notice
      ? `${notice.title}\n게시 ${notice.publishedAt} · 마감 ${notice.closesAt} · ${notice.isCurrent ? "접수기간 내" : "접수 종료 (참고용)"}`
      : lh ? "관할 지역본부 최신 공고 미확인" : "LH 매입약정 외 사업",
    law: "LH 청약플러스 매입임대 공고",
    note: notice ? (notice.isCurrent ? "해당 지역본부 최신 공고 우선 적용. 다른 본부·과거 공고 혼용 금지" : "종료 공고는 신규 신청 기준으로 확정하지 않음") : "",
    status: notice ? (notice.isCurrent ? "verified" : "candidate") : lh ? "missing" : "candidate",
    sources: noticeSource ? [noticeSource, ...(notice?.guideUrl ? [{ title: "설계·시공 가이드라인 첨부", url: notice.guideUrl, kind: "lh" as const }] : [])] : [],
  });
  // 공고 전문 핵심조항(근생·사전컨설팅·혼합·접수) + 접수 마감까지 남은 날
  if (notice && lh) {
    const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Seoul" });
    const close = notice.closesAt.replace(/\./g, "-");
    const dday = Math.round((Date.parse(close) - Date.parse(today)) / 86_400_000);
    const kc = notice.keyClauses ?? [];
    put({
      id: "lh.key",
      content: [
        `· 접수 마감 ${notice.closesAt} — ${dday > 0 ? `D-${dday}` : dday === 0 ? "오늘 마감" : `마감됨 (다음 공고 대기)`}`,
        ...kc.map((c) => `· ${c.topic}: ${c.text.slice(0, 220)}${c.page ? ` (p.${c.page})` : ""}`),
      ].join("\n"),
      law: notice.title,
      note: kc.length ? "공고문 PDF 전문에서 자동 검색한 원문 (주차·평면 수치와 별도)" : "공고문 전문에서 핵심조항을 찾지 못함 — 공고문 직접 확인",
      status: kc.length ? (notice.isCurrent ? "verified" : "candidate") : "candidate",
      params: { lhCloseDday: dday },
      sources: noticeSource ? [{ ...noticeSource, excerpt: kc.map((c) => c.text).join("\n"), verbatim: true, highlights: kc.map((c) => c.text.slice(0, 80)) }] : [],
    });
  }
  // 검증 규칙이 없으면 공고문 추출 문구에서 해당 행에 맞는 문장을 골라 내용으로 쓴다.
  const noticeLines = (rowId: string) => {
    const qs = (notice?.extractedCriteria ?? []).filter((c) => lhCriterionRow(c.quote) === rowId);
    const lines = [...new Set(qs.flatMap((c) => keySentences(c.quote, rowId)))].map((l) => l.length > 170 ? l.slice(0, 170) + "…" : l).slice(0, 3);
    return { lines, pages: pageLabel(qs.map((c) => c.page)) };
  };
  const scaleQ0 = noticeLines("lh.scale");
  const scaleExtra = scaleQ0.lines.length ? [] : [...new Set((notice?.extractedCriteria ?? []).map((c) => c.quote).filter((q) => /전용\s*(면적\s*)?\d+(\.\d+)?\s*(㎡|m2|제곱미터)|\d+\s*(호|세대)\s*이상|\d\s*룸|방\s*\d\s*개/.test(q) && !/주차|기계식|0[.]3\s*대/.test(q)))]
    .map((l) => l.replace(/\s+/g, " ").slice(0, 170)).slice(0, 3);
  const scaleQ = scaleQ0.lines.length ? scaleQ0 : { lines: scaleExtra, pages: pageLabel((notice?.extractedCriteria ?? []).filter((c) => scaleExtra.some((l) => c.quote.replace(/\s+/g, " ").startsWith(l.slice(0, 40)))).map((c) => c.page)) };
  const commQ0 = noticeLines("lh.community");
  const commExtra = commQ0.lines.length ? [] : [...new Set((notice?.extractedCriteria ?? []).map((c) => c.quote).filter((q) => /커뮤니티|관리사무소|경비실/.test(q)))].map((l) => l.replace(/\s+/g, " ").slice(0, 170)).slice(0, 3);
  const commQ = commQ0.lines.length ? commQ0 : { lines: commExtra, pages: pageLabel((notice?.extractedCriteria ?? []).filter((c) => /커뮤니티|관리사무소|경비실/.test(c.quote)).map((c) => c.page)) };
  put({
    id: "lh.scale",
    content: rules
      ? `일반지역 ${rules.minimumHomes}호 이상 / 규제지역 ${rules.regulatedMinimumHomes}호 이상\n청년 전용 ${rules.youthMinimumArea}~${rules.youthMaximumArea}㎡(${rules.youthRooms}룸 이상) · 신혼 전용 ${rules.newlywedMinimumArea}㎡ 이상(${rules.newlywedRooms}룸 이상)`
      : scaleQ.lines.length ? scaleQ.lines.join("\n") : "공급유형별 최소 전용면적·호수·평면요건 (공고문 확인)",
    law: notice ? notice.title + scaleQ.pages : "LH 지역본부 공고",
    note: site.supplies.length ? "계획 공급유형: " + site.supplies.join(", ") : "",
    status: rules && notice?.isCurrent ? "verified" : lh ? "candidate" : "missing",
    params: rules ? { lhMinHomes: rules.minimumHomes } : undefined,
    sources: noticeSource ? [noticeSource] : [],
  });
  put({
    id: "lh.community",
    content: rules
      ? `${rules.communityThreshold}세대 이상 커뮤니티 시설 · ${rules.managementOfficeThreshold}세대 이상 관리사무소`
      : commQ.lines.length ? dedupeLoose(commQ.lines.flatMap(splitItems).map((l) => l.replace(/\s*\d+\.\s*권장사항.*$/, "").trim())
          .filter((l) => /경비실|관리사무소|관리실|커뮤니티|주거세대|휴게실/.test(l) && !/설치기준$/.test(l))).slice(0, 4).map((l) => "· " + shortLine(l, 80)).join("\n") || "커뮤니티·관리사무소·경비실 설치 기준 (공고문 확인)"
      : "커뮤니티·관리사무소·경비실 설치 기준 (공고문 확인)",
    law: notice ? notice.title + commQ.pages : "LH 지역본부 공고",
    note: "",
    status: rules && notice?.isCurrent ? "verified" : lh ? "candidate" : "missing",
    params: rules ? { lhCommunityThreshold: rules.communityThreshold, lhCommunitySqmPerHome: 1 } : undefined,
    sources: noticeSource ? [noticeSource] : [],
  });

  if (lh) {
    // LH 신축 매입임대 설계 가이드라인 2026.9 개정 (reference/lh-design-guideline-2026-09.md) — 규모·배치를 바꾸는 항목만
    put({
      id: "lh.guide",
      content: [
        "· 층고 2.8m · 반자 2.3m (상향은 LH 협의) — 연번 74",
        "· 4층 이상 또는 고령자형은 엘리베이터 필수(미설치 매입제외) — 연번 15",
        "· 주차 50대 이상이면 램프 2차선·폭 6m, 막다른 곳 회차공간 2.5×5m — 연번 109·110",
        "· 지하 PIT 하부 유효 1.8m · 전기실 최하층 설치 금지(KDS 32 10 11) — 연번 105, 설명회",
        "· 공동주택 50세대·오피스텔 150호 이상: 관리사무소 + 근로자 휴게시설(6㎡ 이상) — 연번 99",
        "· 근생 복합 시 출입구·계단·승강기 분리 · 커뮤니티는 지상 1층 원칙 — 연번 43·94",
        "· 기계식은 엘리베이터·평면왕복·다층순환만, 타워 위 세대 금지 · 카리프트 정류장 1면·O.H 4m — 연번 112·115·117·118",
        "· 재심의: 세대수·전용합계·연면적 10% 이상 증감, 주차·코어·주동 변경 — 설명회",
      ].join("\n"),
      law: "LH 신축 매입임대주택 설계 가이드라인 (2026.9 개정) · 2026 하반기 매입사업 설명회",
      note: "원문 365항은 reference/lh-design-guideline-2026-09.md",
      status: "verified",
      sources: [{ title: "LH 신축 매입임대주택 설계 가이드라인(2026.9 개정)", url: "https://apply.lh.or.kr", excerpt: "사용자 제공 원본(2-1 개정전문·2-2/2-3 붙임자료·설명회 발표자료)에서 추출 — 저장: reference/lh-design-guideline-2026-09.md" } as SourceRef],
    });
  }

  // ── 검증 근거 라이브러리 (우선 적용) ──
  const libRows = new Set<string>();
  for (const entry of matchLibrary(ctx)) {
    for (const patch of entry.rows(ctx)) {
      // 지역·지구(zone.*) 보강은 토지이용계획에서 해당 지역·지구가 실제로 검출된 경우에만
      if (patch.id.startsWith("zone.") && !rows.has(patch.id)) continue;
      applyPatch(rows, patch, entry.title); libRows.add(patch.id);
    }
  }
  // ── 서울 지구단위계획: 서울도시공간포털 획지 결정내용 (모든 서울 지구단위계획구역 필지 자동 적용) ──
  if (review?.seoulDistrictPlan) {
    const renewal = (review.siteFacts?.designations ?? []).some((d) => /재정비촉진/.test(d.name) && d.conflict !== "접함");
    for (const patch of seoulPlanRows(review.seoulDistrictPlan, { renewal, zone: zoneName })) {
      const cur = rows.get(patch.id);
      // 원문 대조로 등록한 라이브러리 계획값이 포털 자료보다 최신이면 라이브러리 유지
      const libDate = Math.max(0, ...(cur?.sources ?? []).filter((x) => x.kind === "plan" && libRows.has(patch.id)).map((x) => Date.parse(x.effectiveDate ?? "") || 0));
      const upisDate = Date.parse(review.seoulDistrictPlan.decisionDate ?? review.seoulDistrictPlan.dataDate ?? "") || 0;
      if (cur && cur.status === "verified" && libDate > upisDate) continue;
      let merged = patch;
      // 용도: 지구단위계획 불허용도 + 조례(용도지역 건축제한) 중 엄격한 쪽 — 예) 서울 일반상업 공동주택 단독 금지(별표 9)는 지구단위계획에 없어도 적용
      if (patch.id === "plan.use" && cur && ["verified", "user"].includes(cur.status) && cur.params) {
        const rank = { allowed: 0, conditional: 1, prohibited: 2 } as const;
        const keys = ["useApartment", "useUrban", "useOfficetel"] as const;
        const params = { ...(cur.params ?? {}), ...(patch.params ?? {}) };
        const stricter: string[] = [];
        for (const k of keys) {
          const a = cur.params[k], b = patch.params?.[k];
          if (a && b && rank[a] > rank[b]) { (params as Record<string, unknown>)[k] = a; stricter.push(k === "useApartment" ? "공동주택" : k === "useUrban" ? "도시형생활주택" : "오피스텔"); }
        }
        const L = { allowed: "가능", conditional: "조건부", prohibited: "불가" } as const;
        const cond = (k: "useApartment" | "useUrban") => params[k] === "conditional" ? " (주거복합만)" : "";
        const head = `**공동주택: ${L[(params.useApartment ?? "allowed") as "allowed"]}${cond("useApartment")} · 도시형생활주택: ${L[(params.useUrban ?? "allowed") as "allowed"]}${cond("useUrban")} · 오피스텔: ${L[(params.useOfficetel ?? "allowed") as "allowed"]}**`;
        const cp = cur.params as Record<string, unknown>;
        const mixLine = stricter.length && (params.useApartment === "conditional" || params.useUrban === "conditional")
          ? `· 주거복합 조건 (조례 — ${zoneName || "용도지역"} 건축제한): 주거 외 용도 연면적 ${cp.nonResidentialMinRatio ?? 10}% 이상 (오피스텔은 주거 외 용도로 안 침) · 주거 부분 용적률 ${cp.residentialFarCap ?? 400}% 이하${cp.residentialFarCapRelaxed ? `, 임대주택 추가 시 ${cp.residentialFarCapRelaxed}%` : ""}`
          : "";
        const offLine = stricter.includes("오피스텔") ? (cur.content.split("\n").find((l) => /오피스텔/.test(l)) ?? "") : "";
        // 오피스텔은 아래 조건 줄이 설명하므로 '추가 제한' 목록에서는 뺀다
        const others = stricter.filter((x) => !(x === "오피스텔" && offLine));
        const extraLine = !mixLine && others.length ? `· 조례(용도지역 건축제한) 추가 제한: ${others.join("·")}` : "";
        const rest = (patch.content ?? "").split("\n").slice(1);
        merged = { ...patch, params,
          content: stricter.length ? [head, mixLine, extraLine, offLine, ...rest].filter(Boolean).join("\n") : patch.content,
          law: stricter.length ? `${patch.law} + ${cur.law}` : patch.law,
          sources: [...(patch.sources ?? []), ...(stricter.length ? cur.sources : [])] };
      }
      applyPatch(rows, { ...merged, params: merged.params ? { ...(cur?.params ?? {}), ...merged.params } : cur?.params }, "서울도시공간포털");
    }
  }
  // ── 개정 추적: 라이브러리 검증 당시 조례 시행일보다 현재 조례 시행일이 늦으면 재대조 표시 ──
  {
    const ymd = (v?: string | null) => (v ?? "").replace(/\D/g, "").slice(0, 8);
    const current = new Map<string, string>();
    for (const o of [...(review?.ordinances ?? []), ...(review?.laws ?? [])] as Array<{ name: string; enforcementDate: string | null }>) {
      if (o.enforcementDate) current.set(compact(o.name), ymd(o.enforcementDate));
    }
    for (const id of libRows) {
      const row = rows.get(id);
      if (!row) continue;
      const stale = row.sources.filter((src) => (src.kind === "ordinance" || src.kind === "law") && src.effectiveDate)
        .map((src) => ({ src, now: current.get(compact(src.title)) }))
        .filter((x) => x.now && x.now.length === 8 && x.now > ymd(x.src.effectiveDate));
      if (!stale.length) continue;
      const fmtD = (d: string) => `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6, 8)}`;
      rows.set(id, { ...row, status: row.status === "verified" ? "candidate" : row.status,
        note: [`개정됨: ${stale.map((x) => `${x.src.title} 시행 ${fmtD(x.now!)} (검증 기준 ${fmtD(ymd(x.src.effectiveDate))})`).join(", ")} → 개정 조문으로 값 재대조 필요`, row.note].filter(Boolean).join(" · ") });
    }
  }
  // ── 개정 추적(계획): 라이브러리 계획 근거 고시보다 최신인 고시에 이 지번이 실려 있으면 재대조 표시 ──
  {
    const newer = (review?.planDecision?.checked ?? []).filter((c) => c.parcel && c.rule !== "unchanged" && c.date);
    for (const id of libRows) {
      const row = rows.get(id);
      if (!row || row.status !== "verified") continue;
      const planDates = row.sources.filter((x) => x.kind === "plan" && x.effectiveDate).map((x) => Date.parse(x.effectiveDate!));
      if (!planDates.length) continue;
      const latest = Math.max(...planDates);
      const hit = newer.filter((c) => Date.parse(c.date!) > latest && !row.sources.some((x) => compact(x.title).includes(compact(c.gosiNo).replace(/^.*?(제\d)/, "$1"))));
      if (!hit.length) continue;
      rows.set(id, { ...row, status: "candidate", note: [`최신 고시 확인: ${hit.map((c) => `${c.gosiNo}(${c.date})`).join(", ")}에 이 지번이 실림 → 결정내용 재대조`, row.note].filter(Boolean).join(" · ") });
    }
  }

  // ── 최신 결정고시 자동 적용 (토지이음 고시를 최신순으로 확인한 결과) ──
  const dec = review?.planDecision;
  if (dec?.parcel && dec.rule) {
    const p = dec.parcel, r = dec.rule;
    const chain = dec.checked.filter((c) => c.parcel || c.rule !== "none").map((c) => `${c.gosiNo}(${c.date ?? "-"}${c.rule === "found" ? " 결정" : c.rule === "unchanged" ? " 변경없음" : ""})`).join(" → ");
    const gosiSrc = (g: typeof p.gosi, article: string, excerpt: string, highlights: string[]): SourceRef => ({ title: `${g.gosiNo} ${g.title}`.trim(), article, url: g.url, effectiveDate: g.date ?? undefined, excerpt, highlights, kind: "plan" });
    // 검증 라이브러리 값이 이 고시보다 최신 근거면 라이브러리를 유지
    const newest = (id: string) => Math.max(0, ...(rows.get(id)?.sources ?? []).map((x) => Date.parse(x.effectiveDate ?? "") || 0));
    const ruleDate = Date.parse(r.gosi.date ?? "") || 0;
    const blockText = `${p.label}${p.block ? ` 가구 ${p.block}` : ""}${p.lot ? ` · 획지 ${p.lot}` : ""}`;
    if (newest("plan.district") <= ruleDate || !rows.get("plan.district") || rows.get("plan.district")!.status !== "verified") {
      const cur = rows.get("plan.district");
      put({ ...(cur ?? {}), id: "plan.district",
        content: `${blockText}${p.area ? ` (획지면적 ${fmt(p.area)}㎡)` : ""}\n가구·획지 근거: ${p.gosi.gosiNo} (${p.gosi.date ?? "-"})`,
        law: `${p.gosi.gosiNo} 가구 및 획지 결정조서`,
        note: `토지이음 결정고시 최신순 확인: ${chain}`,
        status: "verified", missing: undefined,
        sources: [gosiSrc(p.gosi, "가구 및 획지 결정조서", p.line, [p.line])] } as ReviewRow);
    }
    if (newest("plan.bcrfar") <= ruleDate) {
      put({ ...(rows.get("plan.bcrfar") ?? {}), id: "plan.bcrfar",
        content: `건폐율 ${r.bcr ?? "-"}% 이하\n용적률 ${r.far !== null ? r.far.toLocaleString() : "-"}% 이하 (${p.label}${r.use ? `, 용도 ${r.use}` : ""})`,
        law: `${r.gosi.gosiNo} 건축물 결정조서 (${r.gosi.date ?? "-"})`,
        note: `가장 최근에 결정된 고시 값 적용 · 이후 고시는 변경없음 확인 (${chain})`,
        status: "verified", missing: undefined,
        params: { ...(r.bcr !== null ? { bcr: r.bcr } : {}), ...(r.far !== null ? { far: r.far } : {}) },
        sources: [gosiSrc(r.gosi, `건축물 결정조서 — ${p.label}`, r.lines.join(" · "), r.lines.filter((l) => /%|용도/.test(l)))] } as ReviewRow);
    }
    // 건축선은 '건축한계선·차량출입' 행으로 (원문 그대로 붙이지 않고 대상 획지에 해당하는 선만 한 줄씩)
    const setbackLines = summarizeSetback(r.setback, p.label);
    if (setbackLines.length && (!rows.get("plan.lines") || rows.get("plan.lines")!.status !== "verified" || newest("plan.lines") <= ruleDate)) {
      const cur = rows.get("plan.lines");
      put({ ...(cur ?? {}), id: "plan.lines",
        content: setbackLines.map((l) => `· ${l}`).join("\n"),
        law: `${r.gosi.gosiNo} 건축물 결정조서`, note: `${p.label} 해당분만 발췌 · 위치는 지구단위계획 결정도에서 확인`,
        status: "verified", missing: undefined,
        sources: [gosiSrc(r.gosi, `건축물 결정조서 — ${p.label} 건축선`, r.setback ?? "", setbackLines.map((l) => l.split(" (")[0]))] } as ReviewRow);
    }
    if (newest("plan.height") <= ruleDate && r.height) {
      const h = !r.height || /^-$|없음/.test(r.height) ? "최고높이 지정 없음" : `최고높이 ${r.height}`;
      put({ ...(rows.get("plan.height") ?? {}), id: "plan.height",
        content: `${h.replace(/∙\s*/g, "")} (${p.label})`,
        law: `${r.gosi.gosiNo} 건축물 결정조서`, note: "높이 미지정이면 건축법·일조 등 일반 기준 적용",
        status: "verified", missing: undefined,
        params: r.height && /(\d+)\s*층/.test(r.height) ? { maxFloors: Number(r.height.match(/(\d+)\s*층/)![1]) } : undefined,
        sources: [gosiSrc(r.gosi, `건축물 결정조서 — ${p.label}`, r.lines.join(" · "), [r.height ?? "", r.setback ?? ""].filter(Boolean))] } as ReviewRow);
    }
    const ban = apartmentProhibited(r.useText);
    const offBan = officetelProhibited(r.useText);
    const allowedNames = summarizeAllowedUses(r.useText);
    if ((ban !== null || offBan !== null) && newest("plan.use") <= ruleDate) {
      put({ ...(rows.get("plan.use") ?? {}), id: "plan.use",
        content: [
          `**공동주택·도시형생활주택: ${ban === null ? "확인 필요" : ban ? "불가" : "가능"} · 오피스텔: ${offBan === null ? "확인 필요" : offBan ? "불가" : "가능"}** (${p.label})`,
          allowedNames.length ? `· 허용 용도: ${allowedNames.join(", ")}${/허\s*용\s*용\s*도\s*외/.test(r.useText ?? "") ? " — 그 외 불허" : ""}` : "",
        ].filter(Boolean).join("\n"),
        law: `${r.gosi.gosiNo} 건축물 결정조서`, note: [offBan === false ? "오피스텔은 업무시설로 허용 · 시행지침에 오피스텔 별도 제한이 있는지 확인" : "", "허용·불허 원문은 근거 보기"].filter(Boolean).join(" · "),
        status: "verified", missing: undefined,
        params: (() => {
          const next: Record<string, string> = {
            ...(ban ? { useApartment: "prohibited", useUrban: "prohibited" } : {}),
            ...(offBan ? { useOfficetel: "prohibited" } : offBan === false ? { useOfficetel: "allowed" } : {}),
          };
          // 조례(용도지역 건축제한)가 더 엄격하면 그대로 유지
          const cur = rows.get("plan.use")?.params as Record<string, string> | undefined;
          const rank: Record<string, number> = { allowed: 0, conditional: 1, prohibited: 2 };
          for (const k of ["useApartment", "useUrban", "useOfficetel"]) {
            if (cur?.[k] && (!next[k] || rank[cur[k]] > rank[next[k]])) next[k] = cur[k];
          }
          return next;
        })() as ReviewRow["params"],
        sources: [gosiSrc(r.gosi, `건축물 결정조서 — ${p.label}`, r.useText ?? "", ["공동주택", "업무시설"].filter((w) => (r.useText ?? "").includes(w)))] } as ReviewRow);
    }
  }

  // ── 주거복합 비주거(근린생활시설) 부설주차: 조례 별표(시설면적 ㎡당 1대) → 없으면 주차장법 시행령 별표 1 ──
  {
    const mixedUse = Object.values(Object.fromEntries(rows)).some((r) => typeof r.params?.nonResidentialMinRatio === "number" && r.params.nonResidentialMinRatio > 0);
    if (mixedUse) {
      const ord = collectedOf("park.ordinance").filter((c) => !/설치제한/.test(c.article ?? ""));
      let hit: { sqm: number; src: (typeof ord)[number]; quote: string } | null = null;
      for (const c of ord) {
        const t = c.text.replace(/\s+/g, " ");
        const m = t.match(/제1종\s*근린생활시설[^㎡]{0,80}?시설면적\s*(\d{2,3})\s*㎡당\s*1대/);
        if (m) { hit = { sqm: Number(m[1]), src: c, quote: m[0] }; break; }
      }
      put({
        id: "park.nonres",
        content: hit
          ? `근린생활시설(주거복합 비주거 부분): 시설면적 ${hit.sqm}㎡당 1대 → 규모검토 주차·지하층에 합산`
          : "근린생활시설(주거복합 비주거 부분): 시설면적 200㎡당 1대 (주차장법 시행령 별표 1) → 규모검토 주차·지하층에 합산",
        law: hit ? `${hit.src.title} ${hit.src.article ?? ""}`.trim() : "주차장법 시행령 별표 1",
        note: (() => {
          // 같은 관할 조례에서 업무시설 기준을 읽어 비교 (다른 시 기준을 예로 들지 않음)
          const off = ord.map((c) => c.text.replace(/\s+/g, " ").match(/업무시설[^㎡]{0,80}?시설면적\s*(\d{2,3})\s*㎡당\s*1대/)).find(Boolean);
          const limit = ord.some((c) => /설치제한/.test(c.text));
          return [off ? `비주거를 업무시설로 바꾸면 시설면적 ${off[1]}㎡당 1대 (같은 별표)` : "",
            site.business === "lh-purchase" ? "LH: 근생 주차는 자주식" : "",
            limit ? "부설주차장 설치제한지역이면 조례 기준 따로 적용" : ""].filter(Boolean).join(" · ");
        })(),
        status: "verified",
        params: { parkingNonResSqm: hit?.sqm ?? 200 },
        sources: hit ? [{ title: hit.src.title, article: hit.src.article, url: hit.src.url, excerpt: hit.quote, highlights: [`${hit.sqm}㎡당 1대`], kind: "ordinance" as const }]
          : [{ title: "주차장법 시행령", article: "별표 1 부설주차장의 설치대상 시설물 종류 및 설치기준", url: lawUrl("주차장법 시행령"), excerpt: "제1종 근린생활시설 … 제2종 근린생활시설 … 시설면적 200㎡당 1대", highlights: ["200㎡당 1대"], kind: "law" as const }],
      });
    }
  }

  // ── LH 매입제외 항목 전체 대조 (공고문 '매입 제외 대상' 원문 번호 그대로) ──
  {
    const exs = notice?.exclusions ?? [];
    if (lh && exs.length) {
      const allDes = review?.siteFacts?.designations ?? [];
      const rp = rows.get("zone.renewal-promotion");
      const assessed = exs.map((e) => assessLhExclusion(e, {
        designations: allDes.filter((d) => d.conflict !== "접함").map((d) => d.name),
        renewalRetained: !!rp && rp.status === "verified" && /존치관리구역/.test(rp.content),
        urbanArea: (review?.landUse ?? []).some((l) => /도시지역|주거지역|상업지역|공업지역|녹지지역/.test(l.name)) || zoneNames.some((z) => /주거|상업|공업|녹지/.test(z)),
        roadFronting: allDes.some((d) => /(광로|대로|중로|소로)\d?류/.test(d.name.replace(/\s+/g, ""))) || (review?.siteFacts?.roads ?? []).length > 0,
        nearby: review?.nearbyFacilities ?? undefined,
        inDistrictPlan: districtPlanOf(review) || allDes.some((d) => /지구단위계획/.test(d.name) && d.conflict !== "접함"),
        planPermitsHousing: (() => {
          const u = rows.get("plan.use");
          if (!u || !["verified", "user"].includes(u.status) || !u.params) return null;
          const v = [u.params.useApartment, u.params.useUrban, u.params.useOfficetel];
          return v.every((x) => x === "prohibited") ? false : v.some((x) => x === "allowed" || x === "conditional") ? true : null;
        })(),
      }));
      const exText = exs.map((e) => e.text.replace(/\s+/g, "")).join(" ");
      const order: ExclusionVerdict[] = ["excluded", "conditional", "check", "design", "applicant", "clear"];
      const groups = order.map((v) => ({ v, items: assessed.filter((a) => a.verdict === v) })).filter((g) => g.items.length);
      const lines = groups.flatMap((g) => g.v === "clear"
        ? [`${VERDICT_LABEL.clear}: ${g.items.map((a) => a.no).join("")}`]
        : g.v === "applicant"
        ? [`${VERDICT_LABEL.applicant}: ${g.items.map((a) => `${a.no} ${a.reason}`).join(" / ")}`]
        : g.items.map((a) => `${g.v === "excluded" ? "**" : ""}${a.no} ${VERDICT_LABEL[g.v]}${g.v === "excluded" ? "**" : ""} — ${a.reason}`));
      const bad = assessed.filter((a) => a.verdict === "excluded");
      put({
        id: "lh.exclusions",
        content: (bad.length ? `매입제외 해당 ${bad.length}건 → 그대로는 LH 매입 불가\n` : "") + lines.join("\n"),
        law: `${notice!.title} '매입 제외 대상' ①~${exs[exs.length - 1].no} (${exs.length}개 항목)`,
        note: "공고문 항목 전체를 자동 대조 · '설계로 충족'은 규모검토·설계 조건, '신청인 서류'는 매도신청 시 소명 사항",
        status: notice?.isCurrent ? "verified" : "candidate",
        params: {
          ...(/내진설계범주/.test(exText) ? { lhSeismicHeight: 60 } : {}),
          ...(/고층건축물/.test(exText) ? { lhHighRiseHeight: 120, lhHighRiseFloors: 30 } : {}),
          ...(/굴착깊이20/.test(exText) ? { lhExcavationDepth: 20 } : {}),
        },
        sources: noticeSource ? [{ ...noticeSource, excerpt: exs.map((e) => `${e.no} ${e.text}`).join(" ").slice(0, 1500) }] : [],
      });
    }
  }

  // ── 높이 제한 종합: 계획 높이 vs 대공방어협조구역 위탁고도 vs 비행안전구역 표면높이 (지반고로 지상 높이 환산) ──
  {
    const des = (review?.siteFacts?.designations ?? []).filter((d) => d.conflict !== "접함");
    const eum = review?.eumDesignationText ?? "";
    const ground = review?.ground?.elevation ?? null;
    const site = review?.location ? { lat: Number(review.location.y), lon: Number(review.location.x) } : null;
    const limits: HeightLimit[] = [];
    if (des.some((d) => /대공방어/.test(d.name))) {
      const aa = parseAirDefenseAmsl(eum);
      limits.push(aa !== null ? airDefenseLimit(aa, ground) : { label: "대공방어협조구역", aboveGround: null, detail: "위탁고도(해발 m)는 토지이용계획확인서 원문 표기 — 자동 조회 실패, 재조회 필요", verified: false });
    }
    for (const d of des.filter((x) => /비행안전/.test(x.name))) {
      const fs = parseFlightSafety(d.name) ?? parseFlightSafety(eum);
      if (fs) limits.push(flightSafetyLimit(fs, site, ground));
    }
    // 서울 가로구역별 최고높이: 지구단위·정비구역·재정비촉진지구 등은 해당 계획 높이가 우선(운영지침 제3조③)
    const ph = rows.get("plan.height");
    const planHeightOk = !!ph && ["verified", "user"].includes(ph.status) && typeof ph.params?.maxHeight === "number";
    const exempt = des.some((d) => /지구단위계획|정비구역|재정비촉진|소규모주택정비|시장정비/.test(d.name)) || districtPlanOf(review);
    if (/^서울/.test(ctx.address.trim()) && des.some((d) => /가로구역/.test(d.name)) && !planHeightOk && !exempt && zoneName) {
      const st = seoulStreetHeight({ zone: zoneName, roads: [...(review?.siteFacts?.roads ?? []), ...(review?.siteFacts?.designations ?? []).filter((d) => /(광로|대로|중로|소로)\d?류/.test(d.name.replace(/\s+/g, ""))).map((d) => ({ name: d.name, minWidth: roadClassMin(d.name) }))], bbox: review?.parcel?.bbox });
      if (st) limits.push(st);
    }
    if (limits.length) {
      const h = rows.get("plan.height");
      const planOk = !!h && ["verified", "user"].includes(h.status) && typeof h.params?.maxHeight === "number";
      const cands = [...(planOk ? [{ label: "계획 최고높이", aboveGround: h!.params!.maxHeight as number }] : []), ...limits.filter((l) => l.aboveGround !== null)] as Array<{ label: string; aboveGround: number }>;
      const gov = cands.length ? cands.reduce((a, b) => (b.aboveGround < a.aboveGround ? b : a)) : null;
      const lines = limits.map((l) => l.freeUpTo !== undefined && l.aboveGround === null
        ? `· ${l.label}${l.base ? ` (${l.base})` : ""}: 지상 ${l.freeUpTo}m 이하는 표면높이와 관계없이 건축 가능(법 제10조②)`
        : `· ${l.label}: ${l.aboveGround !== null ? `지상 ${l.aboveGround}m 이하` : "지상 높이 미산정"} — ${l.detail}`);
      const free = limits.filter((l) => l.freeUpTo !== undefined && l.aboveGround === null).map((l) => l.freeUpTo!);
      const freeMin = free.length ? Math.min(...free) : null;
      const allVerified = limits.every((l) => l.verified);
      const military: SourceRef[] = [
        { title: "군사기지 및 군사시설 보호법", article: "제10조(비행안전구역에서의 금지 또는 제한)·별표 1", url: lawUrl("군사기지 및 군사시설 보호법"), kind: "law",
          excerpt: "전술항공작전기지의 제3구역 제5구역 또는 제6구역 … 일정 구역의 지표면으로부터 45미터 높이 이내에서 그 구역의 표면높이 이상인 건축물의 건축 … 할 수 있다", highlights: ["45미터"] },
        ...(() => { const b = site && limits.some((l) => /비행안전/.test(l.label) && l.verified) ? nearestAirBase(site) : null; return b && b.basicEndElev !== null ? [{ title: b.source, url: b.sourceUrl, kind: "api" as const, excerpt: `${b.name} 기본표면 끝 표고 ${b.basicEndElev}m · 중심선 최고 ${b.centerlineMaxElev}m` }] : []; })(),
        ...(review?.ground ? [{ title: review.ground.source, url: review.ground.url, kind: "api" as const, excerpt: `지반고 해발 ${review.ground.elevation}m` }] : []),
      ];
      const head = (h?.content ?? "").split("\n").filter((l) => !l.startsWith("· 대공") && !l.startsWith("· 비행") && !l.startsWith("→ 적용"));
      put({
        id: "plan.height",
        content: [
          gov ? `**${/대공|비행/.test(gov.label) ? "고도제한" : "최고높이"}: 지상 ${gov.aboveGround}m 이하** (${gov.label})` : freeMin !== null ? `**고도제한: 지상 ${freeMin}m(약 ${Math.floor(freeMin / 3.2)}층) 이하는 걸리지 않음** — ${freeMin}m 넘게 지을 때만 표면높이 확인·관할부대 협의` : "**고도제한: 지상 높이 미산정**",
          ...head.filter((l) => !/^\*\*(고도제한|최고높이)/.test(l)), ...lines].join("\n"),
        note: [h?.note, "대공방어협조구역은 위탁고도 초과 시 관할부대 협의(법 제13조) · 지반고는 DEM 추정값(±수 m)"].filter(Boolean).join(" · "),
        status: h && ["verified", "user"].includes(h.status) && allVerified ? h.status : h?.status ?? "candidate",
        params: { ...(h?.params ?? {}), ...(gov ? { maxHeight: gov.aboveGround } : {}) },
        sources: [...(h?.sources ?? []), ...military],
      });
    }
  }

  // 라이브러리로 원문 대조가 끝난 항목은 관련 후보 행도 확정한다.
  const dRow = rows.get("plan.district");
  const planSrc = dRow && dRow.status === "verified" ? dRow.sources.find((x) => x.kind === "plan" && x.url) : undefined;
  const zdp = rows.get("zone.district-plan");
  if (planSrc && zdp && zdp.status === "candidate") {
    rows.set("zone.district-plan", { ...zdp,
      content: zdp.content.split("\n").filter((l) => !l.startsWith("· 확인:")).join("\n") + `\n· 원문 확인: ${dRow!.content.split("\n")[0]}\n· 용도·건폐율·용적률·높이는 '지구단위계획' 행에 반영`,
      note: `${planSrc.title} 원문 대조 완료`, status: "verified", sources: [planSrc, ...zdp.sources], missing: undefined });
  }
  // ── 상위계획 반영 여부: 용도·용적률·높이를 정할 수 있는 계획이 걸려 있는데 결정내용이 아직 반영되지 않았으면 규모검토를 '보류' ──
  {
    const OVERRIDE: Record<string, string> = {
      "zone.district-plan": "지구단위계획", "zone.renewal-promotion": "재정비촉진계획", "zone.redevelopment": "정비계획",
      "zone.small-scale": "소규모주택정비 관리계획", "zone.public-housing-district": "공공주택지구 지구계획", "zone.housing-site": "택지개발 지구단위계획",
      "zone.urban-development": "도시개발 실시계획", "zone.industrial-complex": "산업단지계획", "zone.aging-new-town": "노후계획도시 특별정비계획", "zone.station-area": "역세권개발계획",
    };
    const viaDistrict = new Set(["zone.district-plan", "zone.housing-site", "zone.urban-development", "zone.industrial-complex", "zone.public-housing-district"]);
    const dPlan = rows.get("plan.district");
    const districtDone = !!dPlan && (dPlan.status === "verified" || dPlan.status === "user") && !!rows.get("plan.bcrfar") && ["verified", "user"].includes(rows.get("plan.bcrfar")!.status);
    const open: string[] = [], done: string[] = [];
    for (const [id, label] of Object.entries(OVERRIDE)) {
      const zr = rows.get(id);
      if (!zr) continue;
      const resolved = zr.status === "verified" || zr.status === "user" || (viaDistrict.has(id) && districtDone);
      (resolved ? done : open).push(label);
    }
    if (open.length || done.length) {
      put({
        id: "plan.override",
        content: open.length
          ? `미반영: ${open.join(", ")}\n→ 이 계획이 용도·용적률·높이를 따로 정할 수 있어, 아래 조례 기준 수치는 참고값 · 규모검토는 '보류'로 표시${done.length ? `\n반영 완료: ${done.join(", ")}` : ""}`
          : `반영 완료: ${done.join(", ")}`,
        law: "국토계획법 제52조 · 도시재정비법 제13조 · 도시정비법 등 (개별 계획 우선)",
        note: open.length ? "검토요망: 결정고시에서 대상 필지의 구역 구분(촉진구역·존치관리구역 등)과 건축기준을 찾아 반영하면 보류가 풀림" : "",
        status: "verified",
        params: open.length ? { planOverride: open.join(", ") } : undefined,
        sources: [],
      });
    }
  }

  const useRow = rows.get("plan.use");
  const relax = rows.get("plan.relax");
  if (relax && useRow && (useRow.status === "verified" || useRow.status === "user") && useRow.params?.useApartment === "prohibited" && useRow.params?.useUrban === "prohibited") {
    rows.set("plan.relax", { ...relax,
      content: "공동주택·도시형생활주택: 해당 없음 (용도 불허)\n오피스텔: 완화 없이 기본 용적률로 계산 — 오피스텔(준주택)은 조례의 공공임대주택 완화 대상인지 불명확",
      note: `근거: ${useRow.law} · 오피스텔 완화를 쓰려면 지구단위계획 시행지침·조례의 완화 조문에 준주택 포함 여부 확인`, status: "verified", missing: undefined });
  }
  const minorRow = rows.get("zone.minor");
  if (minorRow && minorRow.status === "candidate") {
    const items = minorRow.content.split("\n").filter(Boolean);
    // 가축사육제한구역(축사 입지 규제)·산업단지/택지 용지 구분 표시는 건축물 규모·용도에 영향 없음
    const harmless = (l: string) => /가축사육제한구역|^·\s*(상업|주거|공업|업무|지원시설|공공시설|산업시설)용지/.test(l);
    if (items.length && items.every(harmless)) {
      rows.set("zone.minor", { ...minorRow, note: "가축사육제한구역은 축사 설치만 제한 · 'OO용지'는 단지계획상 토지용도 표시(지구단위계획 행에서 반영) → 규모·용도 영향 없음", status: "verified" });
    }
  }

  // 지구단위계획 구역인데 획지 기준이 확정되지 않았다면 건폐율·용적률·용도·높이를 후보로 묶는다.
  // 결정조서 지번 대조로 획지가 자동 확정된 경우(라이브러리 등록 구역)는 예외
  if (districtPlanOf(review) && !site.blockNo && !autoBlockOf(ctx.address) && !(review?.planDecision?.parcel && review.planDecision.rule) && !review?.seoulDistrictPlan) {
    for (const id of ["plan.bcrfar", "plan.use", "plan.height"]) {
      const row = rows.get(id);
      if (row && (row.status === "verified" || row.status === "user")) {
        rows.set(id, { ...row, status: "candidate", note: [row.note, "지구단위계획구역: 획지번호 확인 전까지 계산 미적용"].filter(Boolean).join(" · ") });
      }
    }
  }
  if (mixed) {
    const row = rows.get("plan.bcrfar");
    if (row && row.status === "verified") rows.set("plan.bcrfar", { ...row, status: "candidate", note: "혼합 용도지역: 면적별 분리 산정 필요" });
  }

  // 지구단위계획 용적률이 있으면 '공공임대 용적률 완화' 행의 조례 일반값(전체 용적률 N% 이내)을 계획 수치로
  {
    const relax = rows.get("plan.relax"), bf = rows.get("plan.bcrfar");
    const far = bf?.params?.far, allow = bf?.params?.relaxedFar;
    if (relax && typeof far === "number" && (review?.seoulDistrictPlan || /지구단위/.test(bf?.law ?? "")) && /전체 용적률은 \d+% 이내/.test(relax.content)) {
      rows.set("plan.relax", { ...relax, content: relax.content.replace(/전체 용적률은 \d+% 이내/, `전체 용적률은 지구단위계획 기준 ${far}%${typeof allow === "number" && allow > far ? `(허용 ${allow}%)` : ""} 이내`) });
    }
  }
  // 서울 지구단위계획 결정고시 시행지침: 임대주택 완화(허용 + 조례용적률×가산율)·소규모 한시 완화(+N%p)
  {
    const pr = review?.seoulDistrictPlan?.planRules;
    const relax = rows.get("plan.relax"), bf = rows.get("plan.bcrfar");
    const allow = bf?.params?.relaxedFar, std = bf?.params?.far;
    if (pr && relax && typeof allow === "number" && /주거/.test(zoneName ?? "")) {
      const ord = Number(relax.content.match(/기본\s*(\d+)%/)?.[1] ?? std ?? 0) || (typeof std === "number" ? std : 0);
      const r1 = (v: number) => Math.round(v * 10) / 10;
      const rent = pr.rentRates.map((r) => ({ far: r1(allow + ord * r.pct / 100), label: r.years ? `임대의무 ${r.years}년 이상` : "임대주택 건설", condition: `주거지역 임대주택 건설 — 허용 ${allow}% + 조례 ${ord}%×${r.pct}% (지구단위계획 시행지침 · 조례 제51조제1항제1호)` }));
      const temp = pr.tempPlus ? [{ far: allow + pr.tempPlus, label: "소규모 한시 완화", condition: `허용 ${allow}% + ${pr.tempPlus}%p · 조례 제51조제2항제9호 완화조건 준수 · 건축법 건축허가·신고 대상만(30세대 이상 공동주택 = 사업계획승인 → 미적용)${pr.tempUntil ? ` · ${pr.tempUntil}까지 허가 신청` : ""}` }] : [];
      const opts: FarOption[] = [...rent, ...temp];
      if (opts.length) {
        const src = pr.source ? [{ title: pr.source.title, url: pr.source.url, kind: "plan" as const, verbatim: true, excerpt: opts.map((o) => `${o.label} = ${o.far}% (${o.condition})`).join("\n") }] : [];
        rows.set("plan.relax", { ...relax,
          content: [
            `기본: 기준 ${std ?? "-"}% → 인센티브 이행 시 허용 ${allow}%. 아래 조건을 채우면 더 받음`,
            ...(rent.length ? [`· 임대주택을 지으면 → ${rent.map((o) => `${o.far}% (${o.label})`).join(" / ")} — 공동주택 대상, 오피스텔은 해당 여부 별도 확인`] : []),
            ...(temp.length ? [`· 소규모 한시 완화 → ${temp[0].far}%${pr.tempUntil ? ` (${pr.tempUntil}까지 허가 신청)` : ""} — 건축허가 사업만, 30세대 이상 아파트는 불가`] : []),
            rent.length ? `※ 임대 보너스 = 조례 용적률 ${ord}%의 ${pr.rentRates.map((r) => `${r.pct}%`).join("·")} = ${pr.rentRates.map((r) => `+${r1(ord * r.pct / 100)}%p`).join("·")} → 허용 ${allow}%에 더함 (인센티브 없이 임대만 하면 기준 ${std ?? "-"}%에 더함)` : "",
          ].filter(Boolean).join("\n"),
          note: `결정고시 시행지침 원문 자동 판독${pr.tempPlus ? " · 한시 완화는 건축허가 사업만 (30세대 이상 공동주택 = 사업계획승인 → 미적용)" : ""} · 임대주택 완화는 오피스텔(준주택) 적용 여부 별도`,
          law: `${pr.source?.title ?? "지구단위계획 결정고시"} · 서울특별시 도시계획 조례 제51조`,
          status: "verified", params: { ...Object.fromEntries(Object.entries(relax.params ?? {}).filter(([k]) => k !== "relaxedFar")), relaxedFarOptions: opts },
          sources: [...src, ...(relax.sources ?? [])], missing: undefined });
      }
    }
  }
  attachCollected(rows, review, zoneName);
  applySetbackAnnex(rows, review, uses, zoneName);
  applySpacingScope(rows, zoneName);
  markProhibited(rows);
  tidyRows(rows);
  // 오피스텔 조건부인데 면적 한도가 수치로 안 들어간 경우(라이브러리·검토자 입력 행 등): 내용·근거 원문에서 다시 판독
  {
    const u = rows.get("plan.use");
    if (u && u.params?.useOfficetel === "conditional" && u.params.officetelMaxFloorArea === undefined) {
      const lim = officetelAnnexLimits([u.content, ...(u.sources ?? []).map((x) => x.excerpt ?? "")].join("\n"))
        ?? (() => { const m = [u.content, ...(u.sources ?? []).map((x) => x.excerpt ?? "")].join(" ").match(/(?:업무시설|오피스텔)[^.\n]{0,80}바닥면적의?\s*합계가?\s*(\d+)\s*천\s*(?:제곱미터|㎡)\s*(미만|이하)/); return m ? { maxFloorArea: Number(m[1]) * 1000, minRoad: undefined } : null; })();
      if (lim?.maxFloorArea) rows.set("plan.use", { ...u, params: { ...u.params, officetelMaxFloorArea: lim.maxFloorArea, ...(lim.minRoad ? { officetelMinRoad: lim.minRoad } : {}) } });
    }
  }
  const key = keyIssuesRow(rows);
  if (key) rows.set(key.id, key);
  return orderRows([...rows.values()].map(tidyRow));
}

/**
 * 표 '내용' 칸 공통 정리: 같은 줄 반복 제거.
 * (긴 줄을 기계적으로 자르면 뒤쪽 조건 — 예: '스프링클러 설치 시 적용 제외' — 이 사라지므로 자르지 않는다.
 *  원문 나열 금지는 행마다 요약 함수로 처리하고 테스트로 고정)
 */
function tidyRow(row: ReviewRow): ReviewRow {
  if (!row.content) return row;
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const raw of row.content.split("\n")) {
    const key = raw.replace(/[\s·•∙\-]/g, "");
    if (key && seen.has(key)) continue;
    if (key) seen.add(key);
    lines.push(raw);
  }
  const content = lines.join("\n");
  return content === row.content ? row : { ...row, content };
}

/** 채광·인동거리: 대상지 용도지역에 해당하는 것만. 일반·중심상업지역 공동주택은 건축법 제61조제2항 적용 제외. */
function applySpacingScope(rows: Map<string, ReviewRow>, zoneName: string) {
  const row = rows.get("bld.spacing");
  if (!row || row.status === "user" || !zoneName) return;
  if (/일반상업|중심상업/.test(zoneName)) {
    rows.set("bld.spacing", { ...row,
      content: `해당 없음 — ${zoneName} 공동주택은 채광·인동거리(높이 제한) 적용 제외`,
      law: "건축법 제61조제2항, 시행령 제86조제3항",
      note: "건축법 제61조제2항: '일반상업지역과 중심상업지역에 건축하는 것은 제외한다'",
      status: "verified", missing: undefined });
    return;
  }
  const family = /전용주거/.test(zoneName) ? "전용주거" : /일반주거/.test(zoneName) ? "일반주거" : /준주거/.test(zoneName) ? "준주거"
    : /준공업/.test(zoneName) ? "준공업" : /상업/.test(zoneName) ? "상업" : /공업/.test(zoneName) ? "공업" : /녹지/.test(zoneName) ? "녹지" : "";
  const items = row.content.split("\n").flatMap((l) => l.replace(/^·\s*/, "").split(/(?=\d{1,2}\.\s*[가-힣]+지역\s*[:：])|(?=[①-⑳])/)).map((x) => x.trim()).filter(Boolean);
  const keep = items.filter((x) => { const zones = x.match(/[가-힣]+지역/g) ?? []; return !zones.length || zones.some((z) => family && z.includes(family)); });
  if (keep.length && keep.length < items.length) rows.set("bld.spacing", { ...row, content: keep.map((x) => "· " + x).join("\n") });
}

/** 원문을 옮긴 행을 읽기 쉽게: 단위 축약, 붙어버린 번호 항목 줄바꿈, 줄 길이·개수 제한(원문 전체는 근거 보기) */
function tidyRows(rows: Map<string, ReviewRow>) {
  const skip = new Set(["site.location", "site.overlay", "site.building", "plan.use", "plan.relax"]);
  for (const [id, row] of rows) {
    if (row.status === "user" || skip.has(id) || !row.content) continue;
    let t = row.content
      .replace(/제곱미터/g, "㎡").replace(/퍼센트/g, "%").replace(/(\d)\s*미터/g, "$1m")
      .replace(/(\d)천㎡/g, "$1,000㎡").replace(/\s*•\s*/g, " · ")
      .replace(/([^\n\d])(\d{1,2}\.\s*(?:[가-힣]))/g, (m, a, b) => /[가-힣)\]%㎡m]$/.test(a) ? `${a}\n· ${b}` : m)
      .replace(/[ \t]{2,}/g, " ");
    let lines0 = t.split("\n").map((l) => l.trim()).filter(Boolean)
      // 조문 제목만 있는 줄, '2. 단지형 연립주택 연립주택.' 같은 정의 잔여 줄은 뺀다
      .filter((l) => !/^·?\s*제\d+조(?:의\d+)?\s*\([^)]*\)\s*$/.test(l) && !(/^·?\s*\d\.\s/.test(l) && l.replace(/[\s·.]/g, "").length < 16) && !/^·?\s*\d\.\s*삭제\s*·?$/.test(l));
    // 사업계획승인 대상: 공동주택 관련 항목만
    if (id === "type.approval") { const apt = lines0.filter((l) => !/단독주택/.test(l)); if (apt.length) lines0 = apt; }
    const lines = lines0
      .map((l) => l.length > 150 ? l.slice(0, 148).replace(/\s\S*$/, "") + " …" : l);
    const capped = lines.length > 6 ? [...lines.slice(0, 6), `… 외 ${lines.length - 6}개 항목 (근거 보기에서 원문)`] : lines;
    t = capped.join("\n");
    if (t !== row.content) rows.set(id, { ...row, content: t });
  }
}

/** 불가 판정(용도·기계식·LH 인수 등)을 비고 맨 앞에 '불가:'로 드러낸다. 이미 비고에 불가 문구가 있으면 그대로 둔다. */
const VERDICT_NAME: Partial<Record<string, string>> = {
  useApartment: "공동주택", useUrban: "도시형생활주택", useOfficetel: "오피스텔",
  mechApartment: "기계식(공동주택)", mechUrban: "기계식(도시형생활주택)", mechOfficetel: "기계식(오피스텔)",
  lhMechApartment: "LH 기계식 인수(공동주택)", lhMechUrban: "LH 기계식 인수(도시형생활주택)", lhMechOfficetel: "LH 기계식 인수(오피스텔)",
  lhParking03: "LH 0.3대 특례",
};
/**
 * 건축조례 별표 '대지 안의 공지'에서 공동주택 항목(건축선·인접대지경계선 각각)을 뽑아 내용·형광펜으로 쓴다.
 * 예) 마. 공동주택 • 아파트 : 3미터 이상 단, 도시형생활주택(아파트형)은 2미터 이상 • 연립주택 : 2미터 이상 • 다세대주택 : 1미터 이상
 */
function applySetbackAnnex(rows: Map<string, ReviewRow>, review: SiteReviewResult | null, uses: UseKind[], zoneName = "") {
  const annex = (review?.collected ?? []).find((c) => c.rowId === "bld.setback" && c.article.startsWith("별표") && /대지\s*안?의\s*공지/.test(c.article));
  const row = rows.get("bld.setback");
  if (!row || row.status === "user") return;
  if (!annex) {
    // 조례 본문이 '별표 N'으로 넘기는데 별표를 못 받은 경우: 막연한 문구 대신 무엇을 하면 수치가 나오는지
    const refersAnnex = (review?.collected ?? []).some((c) => c.rowId === "bld.setback" && /별표\s*\d/.test(c.text ?? ""));
    if (refersAnnex && /용도별\)?$/.test(row.content.trim())) {
      rows.set("bld.setback", { ...row, content: "**조례 별표(거리표) 미수집** — 상단 '자료 다시 수집'을 누르면 건축선·인접대지경계선 거리(m)가 용도지역·용도별로 표시됨" });
    }
    return;
  }
  // 표 형식 별표(대상 건축물 / 지역구분 / 띄어야 하는 거리 칸이 줄 단위로 풀린 원문) → 용도지역에 맞는 칸을 골라 결론만
  const tabled = tableSetback(annex.text, zoneName);
  if (tabled) {
    rows.set("bld.setback", {
      ...row,
      content: tabled.lines.join("\n"),
      law: row.law.includes(annex.article.split(" · ")[0]) ? row.law : `${row.law}, ${annex.title} ${annex.article.split(" · ")[0]}`,
      note: [row.note, "용도지역·용도에 해당하는 칸만 표시 (전체 표는 근거 보기)"].filter(Boolean).join(" · "),
      status: "verified",
      sources: row.sources.map((s) => s.title === annex.title && s.article === annex.article ? { ...s, highlights: tabled.picks } : s),
    });
    return;
  }
  const bul = bulletSetback(annex.text, zoneName);
  if (bul) {
    rows.set("bld.setback", {
      ...row,
      content: bul.lines.join("\n"),
      law: row.law.includes(annex.article.split(" · ")[0]) ? row.law : `${row.law}, ${annex.title} ${annex.article.split(" · ")[0]}`,
      note: [row.note, "용도지역·용도에 해당하는 칸만 표시 (도생 5층 이상은 '아파트' 기준 · 전체 표는 근거 보기)"].filter(Boolean).join(" · "),
      status: "verified",
      sources: row.sources.map((s) => s.title === annex.title && s.article === annex.article ? { ...s, highlights: bul.picks } : s),
    });
    return;
  }
  const text = annex.text.replace(/\s+/g, " ");
  const sections = text.split(/(?=\b\d\.\s*(?:건축선|인접\s*대지))/).filter((x) => /^\d\.\s*(건축선|인접)/.test(x));
  // 항목 기호는 가·나·다… 한 글자(점 생략 표기 '라 공동주택'도 있음). [가-하] 범위는 대부분의 한글을 포함하므로 쓰지 않는다.
  const ITEM = "[가나다라마바사아자차카타파하]";
  const itemOf = (sec: string, re: RegExp) => {
    for (const m of sec.matchAll(new RegExp(`${ITEM}\\.?\\s*[^가나다라마바사아자차카타파하][\\s\\S]*?(?=\\s${ITEM}\\.?\\s+[가-힣「｢]|\\s\\d\\.\\s|$)`, "g"))) {
      // 항목 제목(첫 '•' 또는 '다만' 앞, 괄호 안 '…제외' 문구 빼고)에 용도명이 있어야 그 용도 항목
      const body = m[0].replace(new RegExp(`^${ITEM}\\.?\\s*`), "");
      const head = body.split(/\s*[•·]|\s다만|:/)[0].replace(/\([^)]*\)/g, "");
      if (re.test(head)) return body.trim();
    }
    return null;
  };
  // 괄호 속 '다만 …' 예외(역사문화환경 보존지역·정비구역 등)는 원문으로 넘기고 용도별 거리만
  let hadExcept = false;
  const short = (v: string) => v.replace(/\(\s*다만[^)]*\)|\([^)]*제외한다\.?\)/g, () => { hadExcept = true; return ""; })
    .replace(/제곱미터/g, "㎡").replace(/미터/g, "m").replace(/\s*[•]\s*|\s+-\s+/g, " · ").replace(/\s+/g, " ").replace(/^\s*·\s*/, "").trim();
  const commercial = /상업/.test(zoneName);
  const lines: string[] = [];
  const picks: string[] = [];
  for (const sec of sections) {
    const label = /^\d\.\s*건축선/.test(sec) ? "건축선에서" : "인접대지경계선에서";
    const apt = itemOf(sec, /공동주택/);
    const off = itemOf(sec, /업무시설|오피스텔/);
    const parts: string[] = [];
    if (apt) {
      picks.push(apt);
      const sprinklerExempt = /상업지역에\s*건축하는\s*공동주택으로서\s*스프링클러/.test(apt);
      const body = short(apt.replace(/^공동주택\s*/, "").replace(/다만,?\s*상업지역에[^.]*?제외한다\.?/, ""));
      parts.push(`**공동주택** ${body}${sprinklerExempt ? (commercial ? " — 상업지역이라 스프링클러 등 설치 시 적용 제외" : "") : ""}`);
    }
    if (off) {
      picks.push(off);
      // 업무시설 항목은 여러 용도를 나열한 문장이라 거리 수치만 뽑는다
      const plain = off.replace(/\([^()]*(?:\([^()]*\)[^()]*)*\)/g, "");
      const areas = [...plain.matchAll(/([\d,]+)\s*제곱미터\s*이상인\s*경우/g)].map((m) => m[1]);
      const dists = [...plain.matchAll(/-\s*(\d+(?:\.\d+)?)\s*미터\s*이상/g)].map((m) => m[1]);
      const tiers = areas.length && areas.length === dists.length ? areas.map((a, i) => `바닥면적 ${a}㎡ 이상 ${dists[i]}m`).join(" · ")
        : dists.length ? `${dists[0]}m 이상` : "원문 확인";
      const ex = /지구단위계획구역[^)]*건축한계선[^)]*예외/.test(off) ? " (지구단위계획 건축한계선 3m 이상 지정 구역은 예외)" : "";
      parts.push(`**오피스텔(업무시설)** ${tiers}${ex}`);
    }
    else parts.push("**오피스텔(업무시설)** 해당 기준 없음");
    lines.push(`${label}: ${parts.join(" / ")}`);
  }
  if (!picks.length) return;
  rows.set("bld.setback", {
    ...row,
    content: lines.join("\n"),
    ...(hadExcept ? { note: [row.note, "예외(역사문화환경 보존지역·정비구역 등)는 근거 보기"].filter(Boolean).join(" · ") } : {}),
    law: row.law.includes(annex.article.split(" · ")[0]) ? row.law : `${row.law}, ${annex.title} ${annex.article.split(" · ")[0]}`,
    status: "verified",
    sources: row.sources.map((s) => s.title === annex.title && s.article === annex.article ? { ...s, highlights: picks } : s),
  });
}

/**
 * 표 형식 '대지의 공지 기준' 별표(안양시 등): 1. 건축선 / 2. 인접대지경계선 칸에서
 * 공동주택(아파트·상업지역 주상복합)과 그 밖의 건축물(오피스텔 = 업무시설) 거리를 뽑는다. 표 형식이 아니면 null.
 */
export function tableSetback(raw: string, zoneName = ""): { lines: string[]; picks: string[] } | null {
  if (!/지역\s*구분/.test(raw) || !/모든\s*지역/.test(raw)) return null;
  const parts = raw.split(/\n\s*2\.\s*인접\s*대지/);
  if (parts.length < 2) return null;
  const commercial = /상업/.test(zoneName);
  const n = (v: string) => `${Number(v)}m`;
  const lines: string[] = [];
  const picks: string[] = [];
  parts.slice(0, 2).forEach((sec, i) => {
    const label = i === 0 ? "건축선에서" : "인접대지경계선에서";
    let apt: string | null = null;
    const mixedApt = sec.match(/주상복합[^\n]*\n\s*상업\s*지역\s*\n\s*(\d+(?:\.\d+)?)\s*미터/);
    const sprinkler = sec.match(/상업지역에서\s*건축하는\s*공동주택으로서\s*스프링클러[^)]*제외/);
    const aptM = sec.match(/공동주택[\s\S]*?아파트[\s\S]*?지역\s*\n\s*(\d+(?:\.\d+)?)\s*미터\s*이상\s*(?:\(\s*(?:다만,?\s*(15층\s*이하)는\s*)?(\d+(?:\.\d+)?)\s*미터\s*이상\s*\))?/);
    if (commercial && sprinkler) { apt = "상업지역·스프링클러 설치 시 **적용 제외**"; picks.push(sprinkler[0]); }
    else if (commercial && mixedApt) { apt = `${n(mixedApt[1])} (상업지역 주상복합)`; picks.push(mixedApt[0]); }
    else if (aptM) { apt = `${n(aptM[1])}${aptM[3] ? ` (${aptM[2] ? "15층 이하" : "조건부"} ${n(aptM[3])})` : ""}`; picks.push(aptM[0].slice(0, 80)); }
    const big = sec.match(/2,?000\s*제곱미터\s*이상인\s*건축물\s*\n\s*모든\s*지역\s*\n\s*(\d+(?:\.\d+)?)\s*미터/);
    const small = sec.match(/(?:2,?000\s*제곱미터\s*미만인\s*건축물|그\s*밖의\s*모든\s*건축물)\s*\n\s*모든\s*지역\s*\n\s*(\d+(?:\.\d+)?)\s*미터/);
    if (big) picks.push(big[0]);
    const off = big ? `${n(big[1])} (바닥면적 2,000㎡ 이상${small ? `, 미만 ${n(small[1])}` : ""})` : small ? n(small[1]) : null;
    if (!apt && !off) return;
    lines.push(`${label}: **공동주택** ${apt ?? "기준 없음"} / **오피스텔(업무시설)** ${off ?? "기준 없음"}`);
  });
  return lines.length ? { lines, picks } : null;
}

/**
 * 'ㆍ아파트 : 3미터이상' 식 항목형 '대지안의 공지' 별표(의정부시 등). 공동주택은 아파트(도생 5층 이상 포함) 값,
 * 오피스텔은 '정하지 않은 건축물' 항목 값. 상업지역 제외 단서가 붙은 칸은 적용 제외로.
 */
export function bulletSetback(raw: string, zoneName = ""): { lines: string[]; picks: string[] } | null {
  if (!/ㆍ\s*아파트\s*[:：]/.test(raw)) return null;
  const parts = raw.split(/\n\s*2\.\s*인접\s*대지/);
  if (parts.length < 2) return null;
  const commercial = /상업/.test(zoneName);
  const lines: string[] = [];
  const picks: string[] = [];
  parts.slice(0, 2).forEach((sec, i) => {
    const label = i === 0 ? "건축선에서" : "인접대지경계선에서";
    // '라. 공동주택' 항목 머리를 찾음 (앞 항목의 '(공동주택 제외)' 단서와 혼동 방지)
    const head = sec.search(/[가-하]\.\s*공동주택/);
    const ai = head >= 0 ? head : sec.search(/공동주택/);
    let apt: string | null = null;
    if (ai >= 0) {
      const block = sec.slice(ai, ai + 160);
      const am = block.match(/ㆍ\s*아파트\s*[:：]\s*(\d+(?:\.\d+)?)\s*미터/);
      if (commercial && /상업지역에서\s*건축하는\s*공동주택\s*제외/.test(block)) { apt = "상업지역 **적용 제외**"; picks.push("상업지역에서 건축하는 공동주택 제외"); }
      else if (am) { apt = `${Number(am[1])}m (아파트)`; picks.push(am[0]); }
    }
    let off: string | null = null;
    const oi = sec.search(/정하지\s*않[은는]\s*건축물/);
    if (oi >= 0) {
      const block = sec.slice(oi, oi + 160);
      const om = block.match(/ㆍ\s*([^:：ㆍ\n]*?)\s*[:：]\s*(\d+(?:\.\d+)?)\s*미터/) ?? block.match(/ㆍ\s*()(\d+(?:\.\d+)?)\s*미터/);
      if (om) {
        const cond = om[1].trim();
        off = `${Number(om[2])}m${cond ? ` (${cond.replace(/미터/g, "m").replace(/\s+/g, " ")}만${/도로/.test(cond) ? " — 그보다 좁은 도로는 0m" : ""})` : ""}`;
        picks.push(om[0]);
      }
    }
    if (!apt && !off) return;
    lines.push(`${label}: **공동주택** ${apt ?? "기준 없음"} / **오피스텔(업무시설)** ${off ?? "기준 없음"}`);
  });
  return lines.length ? { lines, picks } : null;
}

/** 공고문 쪽번호 표기: " p.11, 12" */
function pageLabel(pages: Array<number | undefined>) {
  const list = [...new Set(pages.filter((p): p is number => typeof p === "number"))].sort((a, b) => a - b);
  return list.length ? ` p.${list.join(", ")}` : "";
}

/** 행별 형광펜 핵심어 */
const ROW_KEYWORDS: Record<string, string[]> = {
  "plan.use": ["건축할 수 있는", "건축할 수 없는", "공동주택", "오피스텔", "업무시설"],
  "plan.bcrfar": ["건폐율", "용적률"],
  "plan.relax": ["완화", "용적률", "임대주택", "공공임대"],
  "plan.height": ["높이", "층수", "가로구역"],
  "bld.sunlight": ["정북", "일조", "높이", "이격", "띄어"],
  "bld.spacing": ["인동", "띄어", "이격", "높이"],
  "bld.setback": ["대지 안의 공지", "건축선", "인접대지경계선", "띄어", "공동주택", "아파트"],
  "bld.landscape": ["조경", "대지면적"],
  "bld.openspace": ["공개공지", "공개 공지", "연면적", "대지면적"],
  "bld.amenity": ["주민공동시설", "부대시설", "세대"],
  "park.ordinance": ["부설주차장", "주차대수", "공동주택", "오피스텔", "시설면적"],
  "park.apartment": ["주차", "세대", "전용면적"],
  "park.mech.ord": ["기계식"],
  "park.mech.lh": ["기계식", "역세권", "비율"],
  "park.lh03": ["0.3대", "전용", "청년", "고령자", "500m"],
  "lh.scale": ["전용", "호 이상", "세대 이상", "최소", "침실", "룸"],
  "lh.community": ["커뮤니티", "관리사무소", "경비실", "주민공동"],
};
export function keySentences(text: string, rowId: string) { return keySentencesFor(text, ROW_KEYWORDS[rowId] ?? [], 2); }

function markProhibited(rows: Map<string, ReviewRow>) {
  for (const [id, row] of rows) {
    const no = Object.entries(row.params ?? {}).filter(([k, v]) => v === "prohibited" && VERDICT_NAME[k]).map(([k]) => VERDICT_NAME[k]!);
    if (!no.length || /^불가/.test(row.note)) continue;
    rows.set(id, { ...row, note: `불가: ${no.join(", ")}${row.note ? " · " + row.note : ""}` });
  }
}

/** 자동 수집 조문·LH 공고 문구를 해당 행 근거로 첨부. 근거 누락 행은 '후보'로 올리되 수치는 확정하지 않는다. */
function attachCollected(rows: Map<string, ReviewRow>, review: SiteReviewResult | null, zoneName: string) {
  const add = (rowId: string, src: SourceRef) => {
    const row = rows.get(rowId);
    if (!row) return;
    const key = (x: SourceRef) => compact(x.title) + "|" + (x.article ?? "").match(/^[^·]+/)?.[0]?.trim() + "|" + (x.excerpt ?? "").slice(0, 24);
    if (row.sources.some((x) => key(x) === key(src) || (x.verbatim && compact(x.title) === compact(src.title) && (x.article ?? "").split(" · ")[0] === (src.article ?? "").split(" · ")[0]))) return;
    rows.set(rowId, {
      ...row,
      sources: [...row.sources, src],
      status: row.status === "missing" ? "candidate" : row.status,
      note: row.status === "missing" ? [row.note, "조문 자동 수집 · 내용 확인 후 수치 입력·확정"].filter(Boolean).join(" · ") : row.note,
    });
  };
  for (const c of review?.collected ?? []) {
    const topic = ORDINANCE_TOPICS.find((t) => t.label === c.topic);
    const national = NATIONAL_ARTICLES.find((n) => n.label === c.topic);
    // 낱말이 아니라 그 행에 필요한 문장(핵심어+수치)을 통째로 형광펜 처리
    const keys = [...(topic?.terms ?? []), ...(ROW_KEYWORDS[c.rowId] ?? [])];
    const sentences = keySentencesFor(c.text, keys, 3, c.kind === "ordinance" ? zoneName ?? undefined : undefined);
    const highlights = sentences.length ? sentences : [...(topic?.terms ?? []), ...(national?.no === 86 ? SUNLIGHT_HIGHLIGHTS : [])];
    add(c.rowId, { title: c.title, article: c.article, url: c.url, effectiveDate: c.effectiveDate ?? undefined, excerpt: c.text, verbatim: true, highlights, kind: c.kind, ...(c.pdfUrl ? { pdfUrl: c.pdfUrl, page: [1] } : {}) });
  }
  const notice = review?.lhNotice;
  const perRow = new Map<string, number>();
  for (const q of notice?.extractedCriteria ?? []) {
    const rowId = lhCriterionRow(q.quote);
    if (!rowId || (perRow.get(rowId) ?? 0) >= 4) continue;
    perRow.set(rowId, (perRow.get(rowId) ?? 0) + 1);
    add(rowId, { title: `${notice!.title} (공고문)`, page: q.page, url: notice!.pdfUrl ?? notice!.url, excerpt: q.quote, verbatim: true, highlights: keySentences(q.quote, rowId), kind: "lh" });
  }
}

/** 도시계획도로 규모(소로2류 등) → 최소 폭(m) */
function roadClassMin(name: string): number | null {
  const m = name.replace(/\s+/g, "").match(/(광로|대로|중로|소로)([123])류/);
  if (!m) return null;
  const T: Record<string, number> = { 광로1: 70, 광로2: 50, 광로3: 40, 대로1: 35, 대로2: 30, 대로3: 25, 중로1: 20, 중로2: 15, 중로3: 12, 소로1: 10, 소로2: 8, 소로3: 4 };
  return T[m[1] + m[2]] ?? null;
}

function applyPatch(rows: Map<string, ReviewRow>, patch: RowPatch, entryTitle: string) {
  const base = rows.get(patch.id) ?? blank(patch.id);
  rows.set(patch.id, {
    ...base, ...patch,
    note: [patch.note ?? base.note].filter(Boolean).join(" · "),
    sources: patch.sources ? mergeSources(patch.sources, base.sources) : base.sources,
    origin: "auto",
    updatedAt: undefined,
    missing: patch.missing,
  } as ReviewRow);
  void entryTitle;
}

/** 라이브러리 요지(summary)와 API 원문(verbatim)이 같은 조문이면 원문을 남긴다 */
function mergeSources(library: SourceRef[], api: SourceRef[]): SourceRef[] {
  const articleNo = (s: SourceRef) => (s.article ?? "").match(/제\d+조(?:의\d+)?/)?.[0] ?? s.article ?? "";
  const verbatim = api.filter((s) => s.verbatim);
  const kept = library.filter((l) => !verbatim.some((v) => compact(v.title) === compact(l.title) && articleNo(v) && articleNo(v) === articleNo(l)));
  return [...kept, ...verbatim.map((v) => ({ ...v, highlights: [...new Set([...(v.highlights ?? []), ...library.filter((l) => articleNo(l) === articleNo(v)).flatMap((l) => l.highlights ?? [])])] }))];
}

const SECTION_ORDER: ReviewRow["section"][] = ["site", "planning", "building", "parking", "lh", "extra"];
export function orderRows(rows: ReviewRow[]): ReviewRow[] {
  const index = (r: ReviewRow) => {
    const i = ROW_ORDER.findIndex((t) => t.id === r.id);
    return i === -1 ? 1000 : i;
  };
  return [...rows].sort((a, b) => {
    const s = SECTION_ORDER.indexOf(a.section) - SECTION_ORDER.indexOf(b.section);
    if (s) return s;
    const ga = rows.findIndex((r) => r.group === a.group), gb = rows.findIndex((r) => r.group === b.group);
    return index(a) - index(b) || ga - gb;
  });
}

/** 재조회 시 검토자가 수정·추가한 행은 유지하고 자동 행만 갱신한다. */
export function mergeRows(previous: ReviewRow[], fresh: ReviewRow[]): ReviewRow[] {
  const kept = previous.filter((r) => r.edited || r.origin === "user");
  const keptIds = new Set(kept.map((r) => r.id));
  return orderRows([...fresh.filter((r) => !keptIds.has(r.id)), ...kept]);
}

export function lawSearchUrl(text: string) {
  return lawUrl(text);
}
