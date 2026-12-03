/**
 * 핵심 검토사항 — 법규검토표 여러 행에 흩어진 조건 중 '대안 선택·세대수·매입 여부'를 바꾸는 것만 모아
 * 서로 부딪히는 조합(예: 지구단위 도생 주차조건 vs LH 0.3대 특례)까지 미리 짚는다.
 */
import type { ReviewRow, RuleParams, SourceRef, UseVerdict } from "./types";

const V = (v: UseVerdict | undefined) => (v === "prohibited" ? "불가" : v === "conditional" ? "조건부" : v === "allowed" ? "가능" : "미확인");

export function keyIssuesRow(rows: Map<string, ReviewRow>): ReviewRow | null {
  const p: RuleParams = {};
  for (const r of rows.values()) if (r.params && (r.status === "verified" || r.status === "user" || r.status === "candidate")) Object.assign(p, r.params);
  const get = (id: string) => rows.get(id);
  const items: string[] = [];
  const srcs: SourceRef[] = [];
  const cite = (id: string) => { const s = get(id)?.sources?.[0]; if (s && !srcs.includes(s)) srcs.push(s); };

  // 1. 용도: 공동주택·도생 단독 불가 → 주거복합
  if (p.useApartment === "conditional" || p.useUrban === "conditional") {
    const cap = p.residentialFarCap, capR = p.residentialFarCapRelaxed, nr = p.nonResidentialMinRatio;
    items.push(`공동주택·도시형생활주택은 단독 건축 불가 → 주거복합만 (주거 외 용도 연면적 ${nr ?? 10}% 이상${cap ? ` · 주거 부분 용적률 ${cap}%${capR ? `, 임대 추가 시 ${capR}%` : ""}` : ""}) · ${/주거용 외 용도'로 볼지/.test(get("plan.use")?.content ?? "") ? "오피스텔을 주거 외 용도로 볼지는 허가권자 해석" : "오피스텔은 주거 외 용도로 안 침"} [→ 건축행위 가능 여부]`);
    cite("plan.use");
  } else if (p.useApartment === "prohibited" || p.useUrban === "prohibited") {
    items.push(`공동주택 ${V(p.useApartment)} · 도시형생활주택 ${V(p.useUrban)} [→ 건축행위 가능 여부]`); cite("plan.use");
  }
  const offLine = (get("plan.use")?.content ?? "").split("\n").find((l) => /오피스텔\(업무시설\):/.test(l) && /너비|바닥면적/.test(l));
  const offBody = offLine ? offLine.replace(/^·\s*(조례 — )?오피스텔\(업무시설\):\s*(불가|조건부)\s*—\s*/, "").replace(/\*\*/g, "") : "";
  if (p.useOfficetel === "prohibited") { items.push(`오피스텔 불가${offBody && /:\s*불가\s*—/.test(offLine ?? "") ? ` — 조례 조건 미충족: ${offBody.slice(0, 200)}` : " (불허용도)"} [→ 건축행위 가능 여부]`); cite("plan.use"); }
  else if (p.useOfficetel === "conditional" && offBody) {
    items.push(`오피스텔 조건부 — ${offBody.slice(0, 400)}${p.officetelMaxFloorArea ? (p.lhParking03 !== undefined || p.lhMechMaxPercent !== undefined
      ? " · LH: 근린생활시설은 매입하지 않고 근생 포함 시 건물 전체 매입제외 가능 → 남는 용적률은 근생으로 채우지 말고 오피스텔 한도까지만"
      : " · 용적률 남는 부분은 근린생활시설 등 다른 용도로") : ""} [→ 건축행위 가능 여부]`); cite("plan.use");
  }
  else if (p.useOfficetel === "conditional") {
    const line = (get("plan.use")?.content ?? "").split("\n").find((l) => /오피스텔/.test(l) && /조례|바닥면적|도로/.test(l));
    items.push(`오피스텔 조건부${line ? ` — ${line.replace(/^·\s*(조례 — )?/, "").replace(/\*\*/g, "").slice(0, 200)}` : " (용도지역 조례 조건 확인)"} [→ 건축행위 가능 여부]`); cite("plan.use");
  }

  // 1-1. LH 공고 전문 핵심조항: 접수 마감·근생·사전컨설팅·혼합
  const lk = get("lh.key");
  if (lk) {
    const d = p.lhCloseDday;
    if (typeof d === "number" && d <= 14) { items.push(`LH 공고 접수 ${d < 0 ? "마감됨 → 다음 공고 기준으로 재검토" : d === 0 ? "오늘 마감" : `마감 D-${d}`} [→ LH 공고 전문 핵심조항]`); cite("lh.key"); }
    const line = (topic: string) => lk.content.split("\n").find((l) => l.startsWith(`· ${topic}:`))?.replace(`· ${topic}: `, "");
    const gs = line("근린생활시설"); if (gs) { items.push(`LH 근생: ${gs.slice(0, 160)} → 근생 없는 계획 우선 [→ LH 공고 전문 핵심조항]`); cite("lh.key"); }
    const pc = line("사전컨설팅"); if (pc) { items.push(`LH 사전컨설팅: ${pc.slice(0, 120)} [→ LH 공고 전문 핵심조항]`); cite("lh.key"); }
  }

  // 2. 지구단위계획 도생 주차조건 ↔ LH 0.3대 특례 충돌
  if (p.urbanParkingUseCondition) {
    const t = (p.parkingUrbanTiers ?? []).map((x) => `전용 ${x.maxArea}㎡ 이하 ${x.ratio}대`).join(" · ");
    items.push(`도시형생활주택(소형주택)은 지구단위계획상 주차 ${t}/세대 확보 시에만 허용 → LH 0.3대 특례로 줄이면 불허용도 (0.3대는 오피스텔로) [→ 주차/도시형생활주택]`);
    cite("park.urban");
  }

  // 3. LH 0.3대 특례
  if (p.lhParking03 && p.lhParking03 !== "prohibited") {
    const tr = p.transitReview;
    items.push(`LH 0.3대 특례: 청년·고령자형 · 전용 ${p.lhParking03MaxArea ?? 30}㎡ 미만 세대만 · 청년형은 역/대학 500m ${tr === "within" ? "충족" : tr === "review" ? "500m 초과(경계) → 미적용, 고령자형은 가능" : "미충족 → 고령자형(입지 제한 없음)으로만 가능"} · LH 선정심의·허가권자 협의 조건부 [→ 주차/LH 0.3대 특례]`);
    cite("park.lh03");
  }

  // 4. LH 기계식 인수 요건
  const mech = [["공동주택", p.lhMechApartment], ["도생", p.lhMechUrban], ["오피스텔", p.lhMechOfficetel]] as const;
  if (mech.some(([, v]) => v)) {
    const ok = mech.filter(([, v]) => v && v !== "prohibited").map(([k]) => k);
    const no = mech.filter(([, v]) => v === "prohibited").map(([k]) => k);
    items.push(`LH 기계식주차: ${ok.length ? `${ok.join("·")}만` : "해당 없음"}${no.length ? ` (${no.join("·")} 불가)` : ""}${p.lhMechMaxPercent ? ` · 총 주차대수의 ${p.lhMechMaxPercent}% 이하 (150세대 미만은 기계식 20대 미만 우대)` : ""} · 0.3대 특례를 적용하면 기계식 설치 지양 · 근린생활시설·타 주택유형·타 입주유형 몫은 자주식 [→ 기계식주차/LH 기준]`);
    cite("park.mech.lh");
  }

  // 5. LH 매입제외 — 해당·조건부 항목
  const ex = get("lh.exclusions");
  if (ex) {
    const lines = ex.content.split(/\n|(?=[①-⑳] )/).map((l) => l.trim()).filter((l) => /^[①-⑳]\s*(해당|매입제외|조건부)/.test(l));
    for (const l of lines.slice(0, 4)) items.push(`LH 매입제외 ${l.slice(0, 120)} [→ LH 공고/매입제외 대조]`);
    if (lines.length) cite("lh.exclusions");
  }
  if (p.lhExcavationDepth) items.push(`굴착깊이 ${p.lhExcavationDepth}m 이상(지하안전평가 대상)이면 LH 매입제외 — 규모검토 지하 층수 확인 (지하 5층 ≈ 19m) [→ 규모검토]`);

  // 6. 높이 미확정
  const h = get("plan.height");
  const hv = (h?.content ?? "").split("\n")[0];
  if (/^\*\*(고도제한|최고높이)/.test(hv)) { items.push(`${hv.replace(/\*\*/g, "")} [→ 최고높이]`); cite("plan.height"); }
  if (h && /대공방어/.test(h.content) && /미산정|조회 실패|재조회|위탁고도\s*\(해발\s*m\)/.test(h.content)) { items.push("대공방어협조구역 위탁고도 미확인 → 토지이용계획확인서(위탁고도 해발 m)로 확인 후 높이 확정 [→ 최고높이]"); cite("plan.height"); }

  // 7. 건축선·차량출입
  const ln = get("plan.lines");
  // 지적 대조 접도 + 차량출입불허 길이로 실제 진출입 가능한 변을 판정 (이면도로가 있다고 가정하지 않는다)
  const rd = get("site.road");
  const roadLen = p.frontageRoadLength;
  const noVeh = Number(ln?.content.match(/차량출입불허구간\s*—\s*대지 경계 약\s*(\d+)m/)?.[1] ?? 0);
  const frontLine = (rd?.content ?? "").split("\n").find((l) => l.startsWith("· 지적 접도:"));
  const facLine = (rd?.content ?? "").split("\n").find((l) => /결정 필지 \(차량 출입 불가/.test(l));
  if (facLine) { items.push(`${facLine.replace(/^· /, "")} → 그 면은 차량 출입구로 못 씀 [→ 접도 조건]`); cite("site.road"); }
  if (frontLine && /닿는 경계 없음/.test(frontLine)) { items.push("접도 없음(지적상 도로 지목 필지에 닿지 않음) → 건축법 제44조 접도(2m) 요건 미충족 가능 · 진입로(통로·사도) 확보 전 건축 불가 [→ 접도 조건]"); cite("site.road"); }
  else if (typeof roadLen === "number" && roadLen > 0) {
    const sides = frontLine ? frontLine.replace("· 지적 접도: ", "") : "";
    const open = noVeh > 0 ? Math.max(0, Math.round(roadLen - noVeh)) : roadLen;
    if (noVeh > 0 && open < 6) { items.push(`도로에 닿은 경계(${Math.round(roadLen)}m)가 거의 전부 차량출입불허 → 차량 진입로 없음 · 공동개발·공동주차출입구 지정 또는 계획 변경 필요 (${sides}) [→ 건축한계선·차량출입]`); cite("plan.lines"); }
    else {
      const oneSide = (frontLine?.match(/측 /g) ?? []).length === 1;
      items.push(`차량 출입: ${sides}${noVeh > 0 ? ` · 차량출입불허 ${noVeh}m 제외 약 ${open}m 구간만` : ""}${oneSide ? " · 도로에 닿은 면이 하나뿐 → 주차 출입구는 이 면에만 (간선도로면 구청 교통 협의)" : ""} [→ 접도 조건]`); cite("site.road");
    }
  } else if (ln && /차량출입불허|직접 차량출입 불허/.test(ln.content)) { items.push("차량출입불허구간 있음 → 지적도로 다른 접도 변이 있는지 확인 후 진출입 위치 결정, 경사로 시작점은 건축선 후퇴부분 밖 [→ 건축한계선·차량출입]"); cite("plan.lines"); }

  // 8. 일괄고시 미대조
  const bg = get("plan.gosi-bulk");
  if (bg && /신규 일괄고시/.test(bg.content)) { items.push("신규 서울시 일괄고시가 대상 구역 목록 미등록 — 고시문 대상 표 확인 필요 [→ 일괄 변경고시]"); cite("plan.gosi-bulk"); }

  // 9. 상위계획 미확정 행
  const pending = [...rows.values()].filter((r) => r.section === "planning" && r.status === "candidate" && /규모|용적률|높이|용도/.test(r.note + r.content)).map((r) => r.sub ?? r.group);
  if (pending.length) items.push(`미확정(후보) 계획 항목: ${[...new Set(pending)].slice(0, 4).join(", ")} — 확정 전 규모 수치는 잠정`);

  if (!items.length) return null;
  return {
    id: "summary.key", group: "핵심 검토사항", section: "site",
    content: items.map((t) => `· ${t}`).join("\n"),
    law: "법규검토표 각 행 자동 종합", note: "대안 선택·세대수·매입 여부를 바꾸는 조건만 모음 — 근거는 [→ ] 표시 행",
    status: "verified", sources: srcs, origin: "auto",
  };
}
