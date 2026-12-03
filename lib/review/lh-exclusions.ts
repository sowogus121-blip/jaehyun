/**
 * LH 신축매입약정 공고문 '매입 제외 대상(매입제외 주택)' 항목 전체 추출 및 대상지 대조.
 * 항목 번호(①~⑳)와 원문을 그대로 보존하고, 대상지·규모검토 자료로 판정 가능한 항목만 판정한다.
 */
export interface LhExclusion { no: string; text: string }

const CIRCLED = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";

export function extractLhExclusions(fullText: string): LhExclusion[] {
  const t = fullText.replace(/\r/g, "");
  // 제목: "매입 제외 대상" / "매입제외 주택" — 바로 뒤 300자 안에 ①이 있어야 목록으로 본다
  const heads = [...t.matchAll(/매입\s*제외\s*(?:대상|주택)/g)].map((m) => m.index!);
  const start = heads.find((i) => /①/.test(t.slice(i, i + 300)));
  if (start === undefined) return [];
  const from = t.indexOf("①", start);
  const endRel = t.slice(from).search(/매도신청\s*접수\s*당시\s*매입공고문상|\n\s*\d{1,2}\s*\.\s*[가-힣]{2,}[^\n]{0,30}\n|$/);
  const body = t.slice(from, from + Math.min(endRel > 0 ? endRel : 8000, 8000));
  const out: LhExclusion[] = [];
  let expect = 0;
  // 번호가 순서대로 증가하는 원문자만 항목 경계로 본다 (본문 속 ①·② 인용 오인 방지)
  const idx: Array<{ no: string; at: number }> = [];
  for (let i = 0; i < body.length; i++) {
    const k = CIRCLED.indexOf(body[i]);
    if (k === expect) { idx.push({ no: body[i], at: i }); expect++; }
  }
  for (let j = 0; j < idx.length; j++) {
    const seg = body.slice(idx[j].at + 1, j + 1 < idx.length ? idx[j + 1].at : undefined);
    const text = seg.replace(/--\s*\d+\s*of\s*\d+\s*--/g, " ").replace(/-\s*\d+\s*-/g, " ").replace(/\s+/g, " ").replace(/\s+([.,)」』])/g, "$1").trim();
    if (text) out.push({ no: idx[j].no, text: text.slice(0, 400) });
  }
  return out;
}

export type ExclusionVerdict = "excluded" | "conditional" | "design" | "applicant" | "clear" | "check";
export interface ExclusionAssessment extends LhExclusion { verdict: ExclusionVerdict; reason: string }

export interface ExclusionContext {
  designations: string[];          // 토지이용계획 지역·지구 (접함 제외)
  renewalRetained?: boolean;       // 재정비촉진지구 중 존치관리구역 (원문 확인)
  urbanArea: boolean;              // 도시지역
  roadFronting: boolean;           // 도시계획도로에 접함
  mechanicalPlanned?: boolean;     // 규모검토 기계식 사용 여부
  inDistrictPlan?: boolean;        // 지구단위계획구역 포함 여부
  planPermitsHousing?: boolean | null; // 지구단위계획 등에서 공동주택·도생·오피스텔 중 하나라도 가능
  nearby?: Array<{ kind: string; name: string; distance: number }>; // 반경 내 시설 (주유소·숙박 등)
}

export function assessLhExclusion(item: LhExclusion, c: ExclusionContext): ExclusionAssessment {
  const t = item.text.replace(/\s+/g, "");
  const has = (re: RegExp) => c.designations.some((d) => re.test(d));
  const near = (re: RegExp, max: number) => (c.nearby ?? []).filter((n) => re.test(n.kind + n.name) && n.distance <= max);
  const r = (verdict: ExclusionVerdict, reason: string): ExclusionAssessment => ({ ...item, verdict, reason });

  if (/재정비촉진지구|정비구역|공공주택지구|택지개발예정지구/.test(t)) {
    if (has(/재정비촉진/)) return c.renewalRetained
      ? r("conditional", "재정비촉진지구 중 존치관리구역 → 단서에 따라 관할 지자체 의견을 들은 후 매입대상 선정 가능")
      : r("excluded", "재정비촉진지구(촉진구역) 내 주택 → 매입제외");
    if (has(/정비구역|정비예정구역/)) return r("excluded", "정비구역 내 주택 → 매입제외 (현지개량 주거환경개선사업 확정·준공 등 단서 해당 시 지자체 의견 후 가능)");
    if (has(/공공주택지구|택지개발(예정)?지구|도심\s*공공주택\s*복합지구/)) return r("excluded", "공공주택지구·택지개발예정지구 등 개발예정지구 내 주택 → 매입제외");
    return r("clear", "토지이용계획에 재정비촉진지구·정비구역·공공주택지구·택지개발예정지구 없음");
  }
  if (/최저주거기준/.test(t)) return r("design", "평면 계획 시 최저주거기준(면적·시설) 충족");
  if (/도시가스|상하수도/.test(t)) return c.urbanArea ? r("clear", "도시지역 — 도시가스·상하수도 공급 지역") : r("check", "비도시지역: 도시가스·상하수도 인입 가능 여부(미설치 시 매도자 설치 조건)");
  if (/사격장|화장장|주유소|9조의2/.test(t)) {
    if (c.nearby === undefined) return r("check", "사격장이 있는 군부대·화장장 500m 이내 여부 (공고에 있으면 주유소 등 위험물 시설 50m)");
    // 공고 원문: "500m 이내에 사격장이 있는 군부대·화장장" — 민간 실내사격장(레저시설)은 문언상 대상 아님
    const military = (c.nearby ?? []).filter((n) => n.distance <= 500 && /군부대|부대|군\s*사격|예비군|훈련장|화장장|화장터|승화원|연화장|화장시설/.test(n.name));
    const civilRange = near(/사격/, 500).filter((h) => !military.includes(h));
    // 위험물 시설(주택건설기준 제9조의2)은 공고 문언에 있을 때만 대조
    const hazardClause = /주유소|9조의2|주택건설기준/.test(t);
    const hazard = hazardClause ? near(/주유소|충전소|석유|가스/, 50) : [];
    const hazardIn = hazard;
    const fmtH = (hs: typeof hazard) => hs.map((h) => `${h.name}(${h.distance}m)`).join(", ");
    if (military.length || hazardIn.length) return r("excluded", `반경 내 시설: ${fmtH([...military, ...hazardIn])}${hazardIn.length ? " — 주유소 등은 25m 초과면 선정 가능 (주택건설기준 제9조의2 단서 확인)" : ""}`);
    if (civilRange.length) return r("check", `민간 사격장 ${fmtH(civilRange)} — 공고는 '사격장이 있는 군부대' 기준이라 민간 실내사격장은 해당 없을 가능성 높음 (군·경 시설 여부 확인)`);
    return r("clear", `지도 검색: 사격장이 있는 군부대·화장장 500m${hazardClause ? ", 주유소·충전소 50m" : ""} 이내 없음`);
  }
  if (/일반숙박시설|위락시설/.test(t)) {
    if (c.nearby === undefined) return r("check", "다자녀형만 해당: 25m 이내 일반숙박·위락시설 여부");
    const hits = near(/모텔|호텔|여관|숙박|유흥|나이트|단란/, 25);
    return hits.length ? r("conditional", `다자녀형 공급 시 매입제외: ${hits.map((h) => `${h.name}(${h.distance}m)`).join(", ")}`) : r("clear", "다자녀형 기준 25m 이내 숙박·위락시설 검색 결과 없음");
  }
  if (/지하|반지하/.test(t) && /세대/.test(t)) return r("design", "지하·반지하 세대 없이 계획 (규모검토는 지상층에만 세대 배치)");
  if (/법률상제한|건축법위반|압류|가압류|경매/.test(t)) return r("applicant", "등기부·건축물대장 위반 여부 — 매도신청인 서류로 소명");
  if (/담장|점유/.test(t)) return r("applicant", "경계측량으로 타인 시설물 점유 여부 소명");
  if (/진입도로|사도/.test(t)) return c.roadFronting ? r("clear", "도시계획도로에 접함 — 진입도로 확보") : r("check", "도시계획도로 접함 미확인: 진입도로 소유(사도 여부) 확인");
  if (/준불연|불연재|마감재료/.test(t)) return r("design", "외벽·필로티 천장·벽 마감재(단열재 포함) 준불연 이상");
  if (/엘리베이터|승강기/.test(t)) return r("design", "엘리베이터 설치 (지상 3층 이하만 예외, 고령자형은 필수)");
  if (/계량기/.test(t)) return r("design", "세대별 전기·수도 계량기 설치");
  if (/직원|임원|직계/.test(t)) return r("applicant", "매도신청인·가족의 LH 전·현 직원 여부");
  if (/청탁|제재/.test(t)) return r("applicant", "LH 제재 이력 여부");
  if (/가이드라인/.test(t)) return r("design", "신축 매입임대주택 설계·시공 가이드라인 준수");
  if (/미분양/.test(t)) return r("clear", "신축 매입약정 — 입주자 모집공고 미분양 아파트 아님");
  if (/기계식/.test(t)) return c.mechanicalPlanned === false ? r("clear", "규모검토 기계식 0대 (전량 자주식)") : r("design", "기계식 주차 없이 전량 자주식으로 계획");
  if (/토지소유권|감정평가동의서/.test(t)) return r("applicant", "토지매매계약·감정평가동의서 제출");
  if (/내진설계범주/.test(t)) return r("design", "높이 60m 초과 시 내진설계범주 'D' 아님을 구조기술사 확인서로 증빙 (규모검토 높이 60m 초과 시 표시)");
  if (/고층건축물|지하안전평가|굴착깊이/.test(t)) return r("design", "30층 미만·높이 120m 미만, 굴착깊이 20m 미만(지하안전평가 비대상)으로 계획 — 규모검토에서 초과 시 불가 처리");
  if (/지구단위계획상.*(불가|건축\(설계\)이불가)/.test(t) && c.inDistrictPlan === false) return r("clear", "지구단위계획구역 아님");
  if (/지구단위계획상.*(불가|건축\(설계\)이불가)/.test(t)) return c.planPermitsHousing === false ? r("excluded", "지구단위계획상 공동주택·도시형생활주택·오피스텔 모두 불가") : c.planPermitsHousing ? r("clear", "지구단위계획상 신축 매입임대 용도(공동주택·도생·오피스텔 중) 건축 가능") : r("check", "지구단위계획 용도 확인 전");
  if (/선반영|변경될것으로판단/.test(t)) return r("design", "현행 지구단위계획·법령 기준으로만 설계 (변경 예정 사항 선반영 금지)");
  return r("check", "공고 원문 기준 해당 여부 판단");
}

export const VERDICT_LABEL: Record<ExclusionVerdict, string> = {
  excluded: "해당(매입제외)", conditional: "조건부", design: "설계로 충족", applicant: "신청인 서류", clear: "해당 없음", check: "현장 확인",
};
