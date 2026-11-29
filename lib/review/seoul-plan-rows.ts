/**
 * 서울도시공간포털 지구단위계획 획지 결정내용 → 법규검토표 행.
 * 숫자(용적률·건폐율·높이)는 포털 도형 속성 그대로, 용도는 결정조서 원문 문구로 판정한다.
 */
import type { SeoulPlanLot } from "../server/seoul-upis";
import type { RowPatch } from "./library";
import type { SourceRef, UseVerdict } from "./types";

const pct = (v: string | null) => { const m = (v ?? "").replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*%/); return m ? Number(m[1]) : null; };
const meters = (v: string | null) => { const m = (v ?? "").replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*m(?!²|2)/i); return m ? Number(m[1]) : null; };
const floors = (v: string | null) => { const m = (v ?? "").match(/(\d+)\s*층/); return m ? Number(m[1]) : null; };

/** 불허용도 원문 → 공동주택·도생·오피스텔 판정 */
export function useVerdictsFromNonuse(text: string | null): { apartment: UseVerdict; urban: UseVerdict; officetel: UseVerdict; notes: string[] } {
  const t = (text ?? "").replace(/\s+/g, " ");
  const notes: string[] = [];
  let apartment: UseVerdict = "allowed", urban: UseVerdict = "allowed", officetel: UseVerdict = "allowed";
  if (/공동주택\s*\(\s*주거용도\s*이외의\s*용도와\s*복합하는\s*경우\s*제외\s*\)/.test(t)) { apartment = "conditional"; notes.push("공동주택 단독 불허 · 주거복합만 가능"); }
  else if (/공동주택\s*중\s*아파트/.test(t)) { apartment = "conditional"; notes.push("공동주택 중 아파트 불허 (연립·다세대만)"); }
  else if (/별표\s*1\s*제2호의?\s*공동주택/.test(t)) { apartment = "prohibited"; notes.push("공동주택 불허"); }
  if (/도시형\s*생활주택\s*중\s*소형주택/.test(t)) { urban = "conditional"; notes.push("도시형생활주택 중 소형주택 불허(단서 조건 충족 시 허용)"); }
  else if (/도시형\s*생활주택/.test(t)) { urban = "prohibited"; notes.push("도시형생활주택 불허"); }
  if (apartment === "prohibited" && urban === "allowed") urban = "conditional";
  if (/오피스텔/.test(t) && !/오피스텔\s*제외/.test(t)) { officetel = "prohibited"; notes.push("오피스텔 불허"); }
  else if (/별표\s*1\s*제14호의?\s*업무시설(?!\s*중)/.test(t)) { officetel = "prohibited"; notes.push("업무시설(오피스텔 포함) 불허"); }
  return { apartment, urban, officetel, notes };
}

export function seoulPlanRows(lot: SeoulPlanLot, opts: { renewal: boolean }): RowPatch[] {
  const src = (article: string, excerpt?: string, highlights?: string[]): SourceRef => ({
    title: `서울도시공간포털 지구단위계획 결정조서 — ${lot.zoneName ?? "지구단위계획구역"}`, article,
    url: lot.portalUrl, effectiveDate: lot.decisionDate ?? lot.dataDate ?? undefined, excerpt, highlights, kind: "plan",
  });
  const base = pct(lot.stanFar), allow = pct(lot.permitFar), cap = pct(lot.maxFar), bcr = pct(lot.bcr);
  const h = meters(lot.top), fl = floors(lot.top);
  const v = useVerdictsFromNonuse(lot.nonuseText);
  const zone = lot.zoneName ?? "지구단위계획구역";
  const dateNote = `결정조서 ${lot.decisionDate ?? "-"} · 도형 작성 ${lot.dataDate ?? "-"}`;
  const rows: RowPatch[] = [{
    id: "zone.district-plan",
    content: `${zone} (포함)\n· 용도·건폐율·용적률·높이는 '지구단위계획' 행에 반영 (서울도시공간포털 획지 결정내용)`,
    law: "국토의 계획 및 이용에 관한 법률 제52조 · 지구단위계획 결정조서",
    note: dateNote, status: "verified", missing: undefined,
    sources: [src("지구단위계획구역", zone, [zone])],
  }, {
    id: "plan.district",
    content: `${zone}${lot.maxSite ? ` · 최대개발규모 ${lot.maxSite}` : ""}${lot.minSite ? ` · 최소개발규모 ${lot.minSite}` : ""}`,
    law: `${zone} 결정조서 (건축물 용도·밀도·높이)`,
    note: dateNote, status: "verified", missing: undefined,
    sources: [src("획지별 결정내용", [lot.stanFar && `기준 ${lot.stanFar}`, lot.permitFar && `허용 ${lot.permitFar}`, lot.maxFar && `상한 ${lot.maxFar}`, lot.bcr && `건폐율 ${lot.bcr}`, lot.top && `최고높이 ${lot.top}`, lot.maxSite && `최대개발규모 ${lot.maxSite}`].filter(Boolean).join(" · "))],
  }];
  if (base !== null || bcr !== null) rows.push({
    id: "plan.bcrfar",
    content: [bcr !== null ? `건폐율 ${lot.bcr}` : "", `용적률 기준 ${lot.stanFar ?? "-"} / 허용 ${lot.permitFar ?? "-"} / 상한 ${lot.maxFar ?? "-"}`].filter(Boolean).join("\n"),
    law: `${zone} 결정조서`, note: "허용: 시행지침 인센티브 항목 이행 · 상한: 공공시설 등 제공(기부채납) 등",
    status: "verified", missing: undefined,
    params: { ...(bcr !== null ? { bcr } : {}), ...(base !== null ? { far: base } : {}), ...(allow !== null && allow > (base ?? 0) ? { relaxedFar: allow, relaxedFarOptions: [{ far: allow, label: "허용용적률", condition: "지구단위계획 시행지침 인센티브 항목 이행" }, ...(cap !== null && cap > allow ? [{ far: cap, label: "상한용적률", condition: "공공시설 등 제공(기부채납) 등" }] : [])] } : {}) },
    sources: [src("건축물 밀도", `기준 ${lot.stanFar ?? "-"} · 허용 ${lot.permitFar ?? "-"} · 상한 ${lot.maxFar ?? "-"} · 건폐율 ${lot.bcr ?? "-"}`, [lot.stanFar ?? "", lot.permitFar ?? ""].filter(Boolean))],
  });
  if (lot.top) rows.push({
    id: "plan.height",
    content: `최고높이 ${lot.top}${lot.lowest ? ` · 최저높이 ${lot.lowest}` : ""} (지구단위계획 — 가로구역별 최고높이 대신 적용)`,
    law: `${zone} 결정조서`, note: "지구단위계획 높이가 가로구역 높이기준보다 우선(서울시 가로구역 운영지침 제3조③)",
    status: "verified", missing: undefined,
    params: { ...(h !== null ? { maxHeight: h } : {}), ...(fl !== null ? { maxFloors: fl } : {}) },
    sources: [src("건축물 높이", `최고높이 ${lot.top}`, [lot.top])],
  });
  if (lot.nonuseText || lot.encuseText || lot.permissionText) rows.push({
    id: "plan.use",
    content: [
      lot.nonuseText ? `불허용도 ${lot.nonuseCode ?? ""}: ${v.notes.length ? v.notes.join(" · ") : "공동주택·도생·오피스텔 불허 문구 없음"}` : "",
      `· 공동주택: ${label(v.apartment)} · 도시형생활주택: ${label(v.urban)} · **오피스텔: ${label(v.officetel)}**`,
      lot.encuseText ? `권장용도 ${lot.encuseCode ?? ""}: ${short(lot.encuseText)}` : "",
      lot.permissionText ? `허용용도: ${short(lot.permissionText)}` : "",
    ].filter(Boolean).join("\n"),
    law: `${zone} 결정조서 (불허·권장·허용용도)`, note: "지구단위계획 불허용도가 조례 허용용도에 우선",
    status: "verified", missing: undefined,
    params: { useApartment: v.apartment, useUrban: v.urban, useOfficetel: v.officetel },
    sources: [src("불허용도", lot.nonuseText ?? undefined, ["공동주택", "도시형", "오피스텔"].filter((k) => (lot.nonuseText ?? "").includes(k)))],
  });
  if (opts.renewal) rows.push({
    id: "zone.renewal-promotion",
    content: `재정비촉진지구 (포함) — 대지는 ${zone}로 관리되는 구역(존치관리구역 등)\n→ 촉진구역이 아니라 지구단위계획에 따라 개별 건축`,
    law: "도시재정비 촉진을 위한 특별법 · 재정비촉진계획(지구단위계획)", note: dateNote,
    status: "verified", missing: undefined, sources: [src("지구단위계획구역", zone, [zone])],
  });
  return rows;
}

const label = (v: UseVerdict) => (v === "prohibited" ? "불가" : v === "conditional" ? "조건부" : "가능");
const short = (t: string) => t.replace(/\s*\n\s*/g, " · ").replace(/「건축법 시행령」\s*별표\s*1\s*/g, "").slice(0, 220);
