/**
 * 핵심 검토사항(한눈에 보기) — 대안 선택·세대수·매입 여부를 바꾸는 조건만 분야별 한 줄로.
 * 표기 원칙: "분야: 결론 · 이유(수치)" — 원문·설명은 각 행(근거 [→ 행 이름])으로 넘긴다.
 */
import type { ReviewRow, RuleParams, SourceRef, UseVerdict } from "./types";

const V = (v: UseVerdict | undefined) => (v === "prohibited" ? "불가" : v === "conditional" ? "조건부" : v === "allowed" ? "가능" : "미확인");
const strip = (s: string) => s.replace(/\*\*/g, "").replace(/^·\s*/, "").trim();

export function keyIssuesRow(rows: Map<string, ReviewRow>): ReviewRow | null {
  const p: RuleParams = {};
  for (const r of rows.values()) if (r.params && (r.status === "verified" || r.status === "user" || r.status === "candidate")) Object.assign(p, r.params);
  const get = (id: string) => rows.get(id);
  const items: string[] = [];
  const srcs: SourceRef[] = [];
  const cite = (id: string) => { const s = get(id)?.sources?.[0]; if (s && !srcs.includes(s)) srcs.push(s); };
  const add = (label: string, text: string, link?: string, id?: string) => { items.push(`**${label}** ${text}${link ? ` [→ ${link}]` : ""}`); if (id) cite(id); };

  // 1. 용도
  const useRow = get("plan.use");
  const offLine = (useRow?.content ?? "").split("\n").find((l) => /오피스텔\(업무시설\):/.test(l) && /너비|바닥면적/.test(l));
  const offCond = offLine ? strip(offLine).replace(/^(조례 — )?오피스텔\(업무시설\):\s*(불가|조건부)\s*—\s*/, "").replace(/\s*\(.*?\)\s*/g, " ").slice(0, 70) : "";
  if (p.useApartment || p.useUrban || p.useOfficetel) {
    const mixed = p.useApartment === "conditional" || p.useUrban === "conditional";
    add("용도", [
      mixed ? `공동주택·도생 주거복합만(비주거 ${p.nonResidentialMinRatio ?? 10}% 이상${p.residentialFarCap ? ` · 주거 ${p.residentialFarCap}%${p.residentialFarCapRelaxed ? `/임대 ${p.residentialFarCapRelaxed}%` : ""}` : ""})`
        : `공동주택 ${V(p.useApartment)} · 도생 ${V(p.useUrban)}`,
      `오피스텔 ${V(p.useOfficetel)}${p.useOfficetel === "conditional" && offCond ? `(${offCond})` : ""}`,
    ].join(" · "), "건축행위 가능 여부", "plan.use");
    if (p.useOfficetel === "conditional" && p.officetelMaxFloorArea && (p.lhParking03 !== undefined || p.lhMechMaxPercent !== undefined)) {
      add("LH 근생", "남는 용적률을 근생으로 채우지 말 것(근생 포함 시 건물 전체 매입제외 가능)", "건축행위 가능 여부");
    }
  }

  // 2. 밀도·높이
  if (typeof p.bcr === "number" || typeof p.far === "number") {
    const lab = (get("plan.district")?.content ?? "").match(/^([A-Z가-힣0-9\-]+)\s*·/)?.[1];
    add("밀도", `건폐 ${p.bcr ?? "-"}% · 용적 ${p.far ?? "-"}%${lab ? ` (지구단위 ${lab})` : ""}`, "건폐율 / 용적률", "plan.bcrfar");
  }
  const h = get("plan.height");
  const hv = strip((h?.content ?? "").split("\n")[0]);
  if (/^(고도제한|최고높이)/.test(hv)) add("높이", hv.replace(/^(고도제한|최고높이):\s*/, "$1 ").replace(/\s*—\s*.*$/, ""), "최고높이", "plan.height");
  if (h && /대공방어/.test(h.content) && /미산정|조회 실패|재조회|위탁고도\s*\(해발\s*m\)/.test(h.content)) add("높이", "대공방어협조구역 위탁고도 미확인 → 토지이용계획확인서로 확인", "최고높이", "plan.height");

  // 3. 접도·차량출입
  const ln = get("plan.lines");
  const rd = get("site.road");
  const roadLen = p.frontageRoadLength;
  const noVeh = Number(ln?.content.match(/차량출입불허구간\s*—\s*대지 경계 약\s*(\d+)m/)?.[1] ?? 0);
  const frontLine = (rd?.content ?? "").split("\n").find((l) => l.startsWith("· 지적 접도:"));
  const facLines = (rd?.content ?? "").split("\n").filter((l) => /결정 필지 \(차량 출입 불가/.test(l));
  const roadsShort = frontLine ? frontLine.replace("· 지적 접도: ", "").split(" · ").map((x) => {
    const side = x.match(/^(\S+?)측/)?.[1] ?? "";
    const name = x.match(/\(([^()]+)\)\s*$/)?.[1] ?? "";
    const w = x.match(/폭 (?:최대 |약 )?(\d+)m/)?.[1];
    return `${side} ${name || "도로"}${w ? `(${/최대/.test(x) ? "≤" : "약 "}${w}m)` : ""}`.trim();
  }).join(", ") : "";
  const facShort = facLines.map((l) => `${l.match(/·\s*(\S+?)측/)?.[1] ?? ""} ${l.match(/= (\S+) 결정/)?.[1] ?? "공공시설"}`.trim()).join(", ");
  if (frontLine && /닿는 경계 없음/.test(frontLine)) add("접도", "지적상 도로에 안 닿음 → 진입로 확보 전 건축 불가", "접도 조건", "site.road");
  else if (typeof roadLen === "number" && roadLen > 0) {
    const open = noVeh > 0 ? Math.max(0, Math.round(roadLen - noVeh)) : roadLen;
    if (noVeh > 0 && open < 6) add("접도", `도로 접한 면 대부분 차량출입불허 → 진입로 없음(공동개발·계획 변경)`, "건축한계선·차량출입", "plan.lines");
    else add("접도", `차량 출입 ${roadsShort}만${noVeh > 0 ? ` (출입불허 ${noVeh}m 제외)` : ""}${facShort ? ` · ${facShort} 쪽은 차량 불가` : ""}`, "접도 조건", "site.road");
  } else if (ln && /차량출입불허|직접 차량출입 불허/.test(ln.content)) add("접도", "차량출입불허구간 있음 → 다른 접도 면 확인", "건축한계선·차량출입", "plan.lines");
  const setback = (ln?.content ?? "").split("\n").map(strip).find((l) => /건축지정선|건축한계선/.test(l));
  if (setback) add("건축선", setback.replace(/\s*\(.*?\)\s*$/, "") + (/\((.*?)\)/.test(setback) ? ` (${setback.match(/\((.*?)\)/)![1]})` : ""), "건축한계선·차량출입", "plan.lines");

  // 4. 주차
  const park: string[] = [];
  if (p.urbanParkingUseCondition) {
    const t = (p.parkingUrbanTiers ?? []).map((x) => `${x.maxArea}㎡↓ ${x.ratio}대`).join("·");
    park.push(`도생은 지구단위 주차(${t}) 확보해야 허용 → 0.3대로 줄이면 불허(0.3대는 오피스텔로)`);
  }
  if (p.lhParking03 && p.lhParking03 !== "prohibited") {
    const tr = p.transitReview;
    park.push(`0.3대 특례 ${tr === "within" ? "청년·고령자" : "고령자형만"}(전용 ${p.lhParking03MaxArea ?? 30}㎡ 미만${tr === "within" ? "" : " · 청년형은 역 500m 밖"})`);
  }
  const mech = [["공동주택", p.lhMechApartment], ["도생", p.lhMechUrban], ["오피스텔", p.lhMechOfficetel]] as const;
  if (mech.some(([, v]) => v)) {
    const ok = mech.filter(([, v]) => v && v !== "prohibited").map(([k]) => k);
    const transitOut = p.lhMechNeedsTransit === 1 && p.transitReview !== undefined && p.transitReview !== "within";
    park.push(transitOut ? "기계식 불가(LH 역세권 500m 요건 미충족)"
      : `기계식 ${ok.length ? `${ok.join("·")}만` : "불가"}${p.lhMechMaxPercent ? ` · 총 ${p.lhMechMaxPercent}% 이하` : ""} · 0.3대 특례 쓰면 기계식 설치 지양`);
  }
  if (park.length) { add("주차", park.join(" · "), "주차", "park.lh03"); cite("park.mech.lh"); if (p.urbanParkingUseCondition) cite("park.urban"); }

  // 5. LH
  const lh: string[] = [];
  const lk = get("lh.key");
  const d = p.lhCloseDday;
  if (lk && typeof d === "number" && d <= 14) lh.push(d < 0 ? "공고 마감됨(다음 공고로 재검토)" : d === 0 ? "오늘 마감" : `마감 D-${d}`);
  if (lk && /근린생활시설/.test(lk.content)) lh.push("근생 매입 안 함(근생 없는 계획)");
  if (lk && /사전컨설팅/.test(lk.content)) lh.push("50호 이상 사전컨설팅");
  const ex = get("lh.exclusions");
  const exLines = (ex?.content ?? "").split(/\n|(?=[①-⑳] )/).map((l) => strip(l)).filter((l) => /^[①-⑳]\s*(해당|매입제외|조건부|현장 확인)/.test(l));
  if (ex) lh.push(exLines.length ? `매입제외 확인: ${exLines.slice(0, 2).map((l) => { const [no, what] = l.split(/\s*—\s*/); return `${no.slice(0, 1)} ${(what ?? no.slice(1)).replace(/^민간 사격장\s*/, "").slice(0, 40)}${/현장 확인/.test(no) ? " 확인" : ""}`; }).join(" / ")}` : "매입제외 해당 없음");
  if (p.lhExcavationDepth) lh.push(`굴착깊이 ${p.lhExcavationDepth}m 이상이면 매입제외(지하 5층≈19m)`);
  if (lh.length) { add("LH", lh.join(" · "), "LH 공고", lk ? "lh.key" : "lh.exclusions"); if (ex) cite("lh.exclusions"); }

  // 6. 서울 일괄고시 미대조 · 미확정 계획
  const bg = get("plan.gosi-bulk");
  if (bg && /신규 일괄고시/.test(bg.content)) add("확인", "신규 서울시 일괄고시 대상 구역 목록 확인", "일괄 변경고시", "plan.gosi-bulk");
  const pending = [...rows.values()].filter((r) => r.section === "planning" && r.status === "candidate" && /규모|용적률|높이|용도/.test(r.note + r.content)).map((r) => r.sub ?? r.group);
  if (pending.length) add("미확정", `${[...new Set(pending)].slice(0, 4).join(", ")} → 확정 전 규모는 잠정`);

  if (!items.length) return null;
  return {
    id: "summary.key", group: "핵심 검토사항", section: "site",
    content: items.map((t) => `· ${t}`).join("\n"),
    law: "법규검토표 각 행 자동 종합", note: "분야별 결론만 · 근거는 [→ ] 행",
    status: "verified", sources: srcs, origin: "auto",
  };
}
