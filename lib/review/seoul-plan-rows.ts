/**
 * 서울도시공간포털 지구단위계획 획지 결정내용 → 법규검토표 행.
 * 숫자(용적률·건폐율·높이)는 포털 도형 속성 그대로, 용도는 결정조서 원문 문구로 판정한다.
 */
import type { SeoulPlanLot } from "../server/seoul-upis";
import type { RowPatch } from "./library";
import type { SourceRef, UseVerdict } from "./types";
import { matchSeoulBulkGosi } from "./seoul-bulk-gosi";
import { zoneGuideFor } from "./seoul-zone-guides";

const pct = (v: string | null) => { const m = (v ?? "").replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*%/); return m ? Number(m[1]) : null; };
const meters = (v: string | null) => { const m = (v ?? "").replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*m(?!²|2)/i); return m ? Number(m[1]) : null; };
const floors = (v: string | null) => { const m = (v ?? "").match(/(\d+)\s*층/); return m ? Number(m[1]) : null; };

/** 불허용도 원문 → 공동주택·도생·오피스텔 판정 (층 구분 머리말 <전층>/<1층> 등 반영) */
export function useVerdictsFromNonuse(text: string | null): { apartment: UseVerdict; urban: UseVerdict; officetel: UseVerdict; notes: string[] } {
  const raw = (text ?? "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  const notes: string[] = [];
  let apartment: UseVerdict = "allowed", urban: UseVerdict = "allowed", officetel: UseVerdict = "allowed";
  const worse = (a: UseVerdict, b: UseVerdict): UseVerdict => (a === "prohibited" || b === "prohibited" ? "prohibited" : a === "conditional" || b === "conditional" ? "conditional" : "allowed");
  let scope = "전층";
  for (const line0 of raw.split(/\n|(?=<[^>]{1,20}>)/)) {
    const line = line0.trim();
    const head = line.match(/^<([^>]{1,20})>/);
    if (head) scope = head[1].replace(/\s+/g, "");
    const partial = !/^(전층|전지역|전체)$/.test(scope);
    const tag = partial ? ` (${scope}만)` : "";
    if (/공동주택/.test(line)) {
      if (/(주거복합|복합하는\s*경우|이외의\s*용도와\s*복합|복합건축물)[^)]*제외/.test(line)) { apartment = worse(apartment, "conditional"); notes.push(`공동주택 단독 불허 · 주거복합만 가능${tag}`); }
      else if (/공동주택\s*중\s*아파트/.test(line)) { apartment = worse(apartment, "conditional"); notes.push(`공동주택 중 아파트 불허${tag}`); }
      else if (/공동주택\s*중\s*기숙사/.test(line) && !/공동주택(?!\s*중)/.test(line.replace(/공동주택\s*중\s*기숙사/, ""))) { /* 기숙사만 불허 */ }
      else { apartment = worse(apartment, partial ? "conditional" : "prohibited"); notes.push(`공동주택 불허${tag}`); }
    }
    if (/도시형\s*생활주택/.test(line)) {
      if (/소형주택/.test(line)) { urban = worse(urban, "conditional"); notes.push(`도시형생활주택 중 소형주택 불허(단서 조건 충족 시 허용)${tag}`); }
      else { urban = worse(urban, partial ? "conditional" : "prohibited"); notes.push(`도시형생활주택 불허${tag}`); }
    }
    if (/오피스텔/.test(line) && !/오피스텔\s*(은|을)?\s*제외/.test(line)) { officetel = worse(officetel, partial ? "conditional" : "prohibited"); notes.push(`오피스텔 불허${tag}`); }
    else if (/제14호의?\s*업무시설(?!\s*중)/.test(line) && !/오피스텔/.test(line)) { officetel = worse(officetel, partial ? "conditional" : "prohibited"); notes.push(`업무시설(오피스텔 포함) 불허${tag}`); }
  }
  // 도시형생활주택은 주택법상 공동주택의 한 형태 → 공동주택 제한을 함께 받는다
  urban = worse(urban, apartment);
  return { apartment, urban, officetel, notes: [...new Set(notes)] };
}

const decode = (t: string) => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&rarr;/g, "→").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ");
/** 결정조서 용도 문구 한 줄 → 짧은 용도명 (예: "건축법시행령별표1제3,4호의근린생활시설중사무소" → "사무소") */
export function useLabel(line: string): string {
  let t = decode(line).replace(/^[\s○●▪■□\-·•※]+/, "").trim();
  t = t.replace(/[「」]/g, "").replace(/건축법\s*시행령|주택법\s*시행령/g, "").replace(/별표\s*1/g, "")
    .replace(/제\s*\d+\s*조(\s*제\s*\d+\s*항)?(\s*제\s*\d+\s*호)?/g, "")
    .replace(/제\s*\d+(\s*,\s*\d+)*\s*호\s*(의|,)?/g, "").replace(/^\s*[,·]\s*/, "").trim();
  t = t.replace(/\s*\d\)\s*$/, "").replace(/^\((.*)\)$/, "$1").trim();
  if (/도시형\s*생활주택\s*중\s*소형주택/.test(t)) return "도시형생활주택(소형주택)";
  t = t.replace(/(시설|주택|업무시설|판매시설)\s*중\s*/g, "$1 중 ").replace(/\s*,\s*/g, ", ").replace(/\s+/g, " ").trim();
  const m = t.match(/ 중 (.+)$/);
  const out = m && !/^\(/.test(m[1]) ? m[1] : t;
  return out.replace(/^\((.*)\)$/, "$1").slice(0, 60);
}
/** 용도 원문 → { 층 구분: [용도] } (머리말 <전층>/<1층> 반영, ※ 비고·일반 문구 제외) */
export function groupUses(text: string | null): Array<{ scope: string; items: string[] }> {
  const groups: Array<{ scope: string; items: string[] }> = [];
  let cur = { scope: "", items: [] as string[] };
  for (const raw of decode(text ?? "").split(/\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const head = line.match(/^<([^>]{1,20})>\s*(.*)$/);
    if (head) { if (cur.items.length) groups.push(cur); cur = { scope: head[1].replace(/\s+/g, ""), items: [] }; if (!head[2]) continue; }
    if (/^※/.test(line) || /해당 용도지역에서 건축할 수 없는/.test(line) || /^-?\s*주차대수 기준/.test(line)) continue;
    const l = useLabel(head ? head[2] : line);
    // 괄호 밖 쉼표로 개별 용도 분리 ("정신병원, 격리병원" → 2개)
    const parts: string[] = []; let depth = 0, buf = "";
    for (const ch of l) { if (ch === "(") depth++; if (ch === ")") depth--; if (ch === "," && depth === 0) { parts.push(buf.trim()); buf = ""; } else buf += ch; }
    parts.push(buf.trim());
    for (const x of parts) if (x && !cur.items.includes(x)) cur.items.push(x);
  }
  if (cur.items.length) groups.push(cur);
  return groups;
}
const usesLine = (text: string | null, max = 8) => groupUses(text).map((g) => `${g.scope ? `${g.scope} — ` : ""}${g.items.slice(0, max).join(", ")}${g.items.length > max ? ` 외 ${g.items.length - max}` : ""}`).join(" / ");

export function seoulPlanRows(lot: SeoulPlanLot, opts: { renewal: boolean; zone?: string }): RowPatch[] {
  const src = (article: string, excerpt?: string, highlights?: string[]): SourceRef => ({
    title: `서울도시공간포털 지구단위계획 결정조서 — ${lot.zoneName ?? "지구단위계획구역"}`, article,
    url: lot.portalUrl, effectiveDate: lot.decisionDate ?? lot.dataDate ?? undefined, excerpt, highlights, kind: "plan",
  });
  const base = pct(lot.stanFar), allow = pct(lot.permitFar), cap = pct(lot.maxFar), bcr = pct(lot.bcr);
  const baseH = (lot.top ?? "").match(/기준높이\s*(\d+(?:\.\d+)?)\s*m/);
  const h = baseH ? Number(baseH[1]) : meters(lot.top), fl = floors(lot.top);
  const zone = lot.zoneName ?? "지구단위계획구역";
  const upisDate = lot.restrictDate ?? lot.dataDate ?? null;
  const bulk = lot.zoneName ? matchSeoulBulkGosi(lot.zoneName, opts.zone) : [];
  // 2026-486: 불허용도의 '공동주택'·'공동주택(주거복합 제외)' 삭제 — 획지 도형이 고시 전 자료면 고시 내용 우선
  const useGosi = bulk.find((b) => b.applies && b.gosi.no === "2026-486" && (!upisDate || upisDate < b.gosi.date));
  const nonuseForVerdict = useGosi && lot.nonuseText ? lot.nonuseText.split("\n").filter((l) => !/공동주택/.test(l) || /기숙사/.test(l)).join("\n") : lot.nonuseText;
  const v = useVerdictsFromNonuse(nonuseForVerdict);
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
    content: `최고높이 ${lot.top}${lot.lowest ? ` · 최저높이 ${lot.lowest}` : ""} (지구단위계획 — 가로구역별 최고높이 대신 적용)${h !== null ? `\n규모검토 적용: ${h}m${/완화|기준높이/.test(lot.top) ? " (완화·상향 높이는 조건 이행 시)" : ""}` : ""}`,
    law: `${zone} 결정조서`, note: "지구단위계획 높이가 가로구역 높이기준보다 우선(서울시 가로구역 운영지침 제3조③)",
    status: "verified", missing: undefined,
    params: { ...(h !== null ? { maxHeight: h } : {}), ...(fl !== null ? { maxFloors: fl } : {}) },
    sources: [src("건축물 높이", `최고높이 ${lot.top}`, [lot.top])],
  });
  if (lot.nonuseText || lot.encuseText || lot.permissionText) rows.push({
    id: "plan.use",
    content: [
      `**공동주택: ${label(v.apartment)} · 도시형생활주택: ${label(v.urban)} · 오피스텔: ${label(v.officetel)}**`,
      lot.nonuseText ? `· 지구단위계획 불허용도: ${v.notes.length ? v.notes.join(", ") : "공동주택·도생·오피스텔은 불허 대상 아님"} (그 밖의 불허: ${usesLine(lot.nonuseText, 6)})` : "",
      useGosi ? `· 서울시고시 ${useGosi.gosi.no}(${useGosi.gosi.date})로 불허용도의 공동주택 삭제 — 획지 도형(${upisDate ?? "-"})은 고시 전 자료라 고시 기준 적용` : "",
      lot.encuseText ? `· 권장용도(인센티브 대상): ${usesLine(lot.encuseText)}` : "",
      lot.permissionText ? `· 허용용도: ${usesLine(lot.permissionText)}` : "",
    ].filter(Boolean).join("\n"),
    law: `${zone} 결정조서 (불허·권장·허용용도)`, note: "지구단위계획 불허용도가 조례 허용용도에 우선",
    status: "verified", missing: undefined,
    params: { useApartment: v.apartment, useUrban: v.urban, useOfficetel: v.officetel },
    sources: [src("불허용도", lot.nonuseText ?? undefined, ["공동주택", "도시형", "오피스텔"].filter((k) => (lot.nonuseText ?? "").includes(k)))],
  });
  if (bulk.length || lot.recentBulkGosi?.length) {
    const lines = bulk.map((b) => {
      const reflect = !b.applies ? "" : b.gosi.upisReflected ? (upisDate && upisDate >= b.gosi.date ? ` → 획지 도형(${upisDate}) 반영됨` : ` → 획지 도형(${upisDate ?? "-"})보다 최신: 고시 내용 우선`) : " → 지구단위계획 수치와 별도로 적용";
      return `· ${b.applies ? "" : "(비해당) "}서울시고시 ${b.gosi.no} (${b.gosi.date}) ${b.gosi.effect}${b.applies ? reflect : ` — ${b.reason}`}`;
    });
    const fresh = (lot.recentBulkGosi ?? []).map((g) => `· 신규 일괄고시 ${g.no} (${g.date}) ${g.title} — 대상 구역 목록 미등록: 고시문 '대상' 표에서 ${zone} 포함 여부 확인`);
    rows.push({
      id: "plan.gosi-bulk",
      content: [...lines, ...fresh].join("\n"),
      law: "서울특별시 지구단위계획 일괄 결정(변경) 고시", note: "여러 구역을 한 번에 바꾼 고시 — 고시문 '대상 구역' 표와 대조",
      status: fresh.length ? "candidate" : "verified", missing: undefined,
      sources: bulk.map((b) => ({ title: `서울특별시고시 제${b.gosi.no}호 — ${b.gosi.title}`, article: "대상 구역 · 결정(변경) 내용", url: encodeURI(b.gosi.url), effectiveDate: b.gosi.date, excerpt: b.gosi.effect, kind: "plan" as const })),
    });
  }
  if (lot.lines && (lot.lines.lines.length || lot.lines.noVehicleLength > 0)) {
    const L = lot.lines;
    const items = L.lines.map((l) => `${l.kind}${l.distance ? ` ${l.distance}m 후퇴` : ""} — 대지 경계 약 ${Math.round(l.length)}m`);
    if (L.noVehicleLength > 0) items.push(`차량출입불허구간 — 대지 경계 약 ${Math.round(L.noVehicleLength)}m (해당 변으로 차량 진출입 불가)`);
    const buildable = L.setbackLoss > 0 ? Math.max(0, Math.round(L.siteArea - L.setbackLoss)) : null;
    rows.push({
      id: "plan.lines",
      content: items.map((t) => `· ${t}`).join("\n") + (buildable !== null ? `\n건축한계선 후퇴 면적 ≈ ${L.setbackLoss.toLocaleString()}㎡ (지적도 대지 ${Math.round(L.siteArea).toLocaleString()}㎡ 기준 안쪽 ≈ ${buildable.toLocaleString()}㎡) → 규모검토 건축면적 상한 = 대지면적 − 후퇴 면적` : ""),
      law: `${zone} 결정조서 (건축선·차량출입)`, note: "서울도시공간포털 도형을 대지 경계와 겹쳐 산정(±1m) · 모서리 중복 미차감(보수적)",
      status: "verified", missing: undefined,
      params: L.setbackLoss > 0 ? { setbackLoss: L.setbackLoss } : undefined,
      sources: [src("건축한계선·차량출입불허구간", items.join(" / "))],
    });
  }
  const guide = zoneGuideFor(lot.zoneName, opts.zone);
  if (guide) {
    const gsrc: SourceRef = { title: guide.source.title, article: "시행지침", url: guide.source.url, effectiveDate: guide.source.date, kind: "plan" };
    const add = (id: string, extra?: string[]) => {
      if (!extra?.length) return;
      const r = rows.find((x) => x.id === id);
      if (r) { r.content = `${r.content ?? ""}\n${extra.map((t) => `· ${t}`).join("\n")}`; r.sources = [...(r.sources ?? []), gsrc]; }
      else if (id === "plan.lines") rows.push({ id, content: extra.map((t) => `· ${t}`).join("\n"), law: guide.source.title, note: "시행지침 원문", status: "verified", missing: undefined, sources: [gsrc] });
    };
    add("plan.bcrfar", guide.bcrfar); add("plan.height", guide.height); add("plan.lines", guide.lines);
    rows.push({ id: "plan.guide", content: guide.guide.map((t) => `· ${t}`).join("\n"), law: guide.source.title, note: "획지 도형에 없는 시행지침 규제·권장 사항", status: "verified", missing: undefined, sources: [gsrc] });
  }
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
