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
    items.push(`공동주택·도시형생활주택은 단독 건축 불가 → 주거복합만 (주거 외 용도 연면적 ${nr ?? 10}% 이상${cap ? ` · 주거 부분 용적률 ${cap}%${capR ? `, 임대 추가 시 ${capR}%` : ""}` : ""}) · 오피스텔은 주거 외 용도로 안 침 [→ 건축행위 가능 여부]`);
    cite("plan.use");
  } else if (p.useApartment === "prohibited" || p.useUrban === "prohibited") {
    items.push(`공동주택 ${V(p.useApartment)} · 도시형생활주택 ${V(p.useUrban)} [→ 건축행위 가능 여부]`); cite("plan.use");
  }
  const offLine = (get("plan.use")?.content ?? "").split("\n").find((l) => /오피스텔\(업무시설\):/.test(l) && /너비|바닥면적/.test(l));
  const offBody = offLine ? offLine.replace(/^·\s*(조례 — )?오피스텔\(업무시설\):\s*(불가|조건부)\s*—\s*/, "").replace(/\*\*/g, "") : "";
  if (p.useOfficetel === "prohibited") { items.push(`오피스텔 불가${offBody && /:\s*불가\s*—/.test(offLine ?? "") ? ` — 조례 조건 미충족: ${offBody.slice(0, 200)}` : " (불허용도)"} [→ 건축행위 가능 여부]`); cite("plan.use"); }
  else if (p.useOfficetel === "conditional" && offBody) {
    items.push(`오피스텔 조건부 — ${offBody.slice(0, 220)}${p.officetelMaxFloorArea ? (p.lhParking03 !== undefined || p.lhMechMaxPercent !== undefined
      ? " · LH: 근린생활시설은 매입하지 않고 근생 포함 시 건물 전체 매입제외 가능 → 남는 용적률은 근생으로 채우지 말고 오피스텔 한도까지만"
      : " · 용적률 남는 부분은 근린생활시설 등 다른 용도로") : ""} [→ 건축행위 가능 여부]`); cite("plan.use");
  }
  else if (p.useOfficetel === "conditional") {
    const line = (get("plan.use")?.content ?? "").split("\n").find((l) => /오피스텔/.test(l) && /조례|바닥면적|도로/.test(l));
    items.push(`오피스텔 조건부${line ? ` — ${line.replace(/^·\s*(조례 — )?/, "").replace(/\*\*/g, "").slice(0, 200)}` : " (용도지역 조례 조건 확인)"} [→ 건축행위 가능 여부]`); cite("plan.use");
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
    items.push(`LH 0.3대 특례: 청년·고령자형 · 전용 ${p.lhParking03MaxArea ?? 30}㎡ 미만 세대만 · 청년형은 역/대학 500m ${tr === "within" ? "충족" : tr === "review" ? "경계(검토요망)" : "미충족"} · LH 선정심의·허가권자 협의 조건부 [→ 주차/LH 0.3대 특례]`);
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
  if (h && /미산정|조회 실패|재조회|위탁고도\s*\(해발\s*m\)/.test(h.content)) { items.push("대공방어협조구역 위탁고도 미확인 → 토지이용계획확인서(위탁고도 해발 m)로 확인 후 높이 확정 [→ 최고높이]"); cite("plan.height"); }

  // 7. 건축선·차량출입
  const ln = get("plan.lines");
  if (ln && /차량출입불허|직접 차량출입 불허/.test(ln.content)) { items.push("차량출입불허구간 있음 → 주차 진출입은 이면도로, 경사로 시작점은 건축선 후퇴부분 밖 [→ 건축한계선·차량출입]"); cite("plan.lines"); }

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
