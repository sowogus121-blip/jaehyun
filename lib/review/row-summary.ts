/**
 * 행별 '결론 한 줄' — 요약본에 보이는 것은 이것뿐, 나머지(조건·원문·비고)는 ▾ 자세히.
 * 앞줄을 잘라 쓰는 게 아니라 행 성격별로 "결론 · 수치"만 뽑는다.
 */
import type { ReviewRow } from "./types";

const clean = (s: string) => s.replace(/\*\*/g, "").replace(/^\s*[·•∙\-]\s*/, "").replace(/\s*\[→[^\]]*\]/g, "").replace(/\s+/g, " ").trim();
const lines = (c: string) => c.split("\n").map(clean).filter(Boolean);
const clip = (s: string, n = 60) => {
  if (s.length <= n) return s;
  const cut = Math.max(s.lastIndexOf(" · ", n), s.lastIndexOf(", ", n), s.lastIndexOf(" — ", n));
  return (cut > 20 ? s.slice(0, cut) : s.slice(0, n).replace(/\s\S*$/, "")) + " …";
};
const num = (s: string, re: RegExp) => s.match(re)?.[1];

export function rowSummary(row: ReviewRow): string {
  const c = row.content ?? "";
  if (!c.trim()) return row.missing ? `근거 누락: ${row.missing}` : "";
  if (/^(해당 없음|해당없음)/.test(c.trim())) return "해당 없음";
  const L = lines(c);
  const first = L[0] ?? "";
  switch (row.id) {
    case "site.road": {
      const roads = (L.find((l) => l.startsWith("지적 접도:")) ?? "").replace("지적 접도: ", "").split(" · ").map((x) => {
        const side = x.match(/^(\S+?)측/)?.[1] ?? "";
        const name = x.match(/\(([^()]+)\)\s*$/)?.[1] ?? "도로";
        const w = x.match(/폭 (?:최대 |약 )?(\d+)m/)?.[1];
        return `${side} ${name}${w ? ` ${/최대/.test(x) ? "≤" : "약 "}${w}m` : ""}`.trim();
      }).filter((x) => x && !/닿는 경계 없음/.test(x));
      const fac = L.filter((l) => /결정 필지/.test(l)).map((l) => `${l.match(/^(\S+?)측/)?.[1] ?? ""} ${l.match(/= (\S+) 결정/)?.[1] ?? ""}`.trim());
      if (/닿는 경계 없음/.test(c)) return "지적상 도로에 안 닿음 (맹지 가능)";
      return [roads.length ? `차량 출입: ${roads.join(", ")}` : clip(first), fac.length ? `${fac.join(", ")}(차량 불가)` : ""].filter(Boolean).join(" · ");
    }
    case "site.building": return /표제부 없음/.test(c) ? "기존 건축물 없음(나대지)" : clip(first);
    case "site.overlay": {
      const items = L.map((l) => l.replace(/\s*\((포함|저촉|접함)\)$/, "")).filter((l) => !/^(도시지역|.*지역)$/.test(l) || /경관|정비|구역/.test(l));
      const key = items.filter((l) => /비행안전|대공|경관|지구단위|정비|재정비|고도|문화재|보호구역|개발제한|역사/.test(l));
      return key.length ? `${key.slice(0, 4).join(" · ")}${L.length > key.length ? ` 외 ${L.length - key.length}건` : ""}` : `${L.length}건 (규모 영향 낮음)`;
    }
    case "plan.override": return clip(first.replace(/^반영 완료:\s*/, "반영: "));
    case "plan.district": return clip(first.replace(/^(\S+) · 획지 \1/, "획지 $1"));
    case "plan.use": return clip(first, 70);
    case "plan.bcrfar": {
      const b = num(c, /건폐율\s*(\d+(?:\.\d+)?)%/), f = num(c, /용적률\s*(\d+(?:\.\d+)?)%/);
      return b || f ? `건폐율 ${b ?? "-"}% · 용적률 ${f ?? "-"}%` : clip(first);
    }
    case "plan.relax": {
      if (/^\**완화 미적용|완화 없이 기본 용적률/.test(c.trim()) || (/해당 없음/.test(c) && /완화 없이/.test(c))) return "완화 미적용 (기본 용적률)";
      if (/조례 완화 조항 있음/.test(c)) return clip(first, 70);
      const r = L.find((l) => /\d+%/.test(l));
      return clip(r ?? first);
    }
    case "plan.height": return /^높이 제한 없음/.test(first) ? clip(first.replace(/^높이 제한 없음 — 고도지구·가로구역 최고높이 지정 없음 · /, "높이 제한 없음 — "), 70) : clip(first.replace(/\s*—.*$/, ""), 60);
    case "plan.lines": return clip(L.filter((l) => /선|출입/.test(l)).slice(0, 1).join("") || first);
    case "type.urban": return "욕실·부엌 독립 · 지하층 세대 금지";
    case "type.approval": {
      if (/주상복합\(주택 연면적 90% 미만/.test(first)) return "주상복합(주택 90% 미만·300세대 미만) → 건축허가";
      return /30세대/.test(c) ? "30세대 이상이면 사업계획승인 (미만은 건축허가)" : clip(first);
    }
    case "bld.sunlight": return clip(first);
    case "bld.spacing": {
      const t = L.find((l) => /채광창 벽면 앞/.test(l));
      return t ? t.replace("채광창 벽면 앞 이격: 건축물 각 부분 ", "채광창 앞 ") : clip(first);
    }
    case "bld.setback": {
      if (L.some((l) => /^(건축선|인접대지경계선)에서: 공동주택/.test(l))) {
        const pick = (l: string, key: RegExp) => {
          const seg = l.split(" / ").find((x) => key.test(x)) ?? "";
          return /적용 제외/.test(seg) ? "제외" : seg.match(/(\d+(?:\.\d+)?)m/)?.[0] ?? "-";
        };
        return L.filter((l) => /^(건축선|인접대지경계선)에서:/.test(l)).map((l) => `${/^건축선/.test(l) ? "건축선" : "인접대지"} 공동주택 ${pick(l, /공동주택/)}·오피스텔 ${pick(l, /오피스텔/)}`).join(" / ");
      }
      const out = L.map((l) => {
        const side = /^건축선/.test(l) ? "건축선" : /^인접/.test(l) ? "인접대지" : "";
        const apt = num(l, /공동주택\s*-?\s*아파트\s*:?\s*(\d+(?:\.\d+)?)m/);
        const off = num(l, /오피스텔\(업무시설\)\s*(?:바닥면적\s*[\d,]+㎡\s*이상\s*)?(\d+(?:\.\d+)?)m/);
        return side ? `${side} ${[apt ? `아파트 ${apt}m` : "", off ? `오피스텔 ${off}m` : ""].filter(Boolean).join("·") || "기준 확인"}` : "";
      }).filter(Boolean);
      return out.length ? out.join(" / ") : clip(first);
    }
    case "bld.landscape": {
      const tier = first.match(/^연면적\s*([\d,]+㎡\s*이상)\s*→\s*대지면적의\s*(\d+(?:\.\d+)?)%/);
      if (tier) return `조경 ${tier[2]}% (연면적 ${tier[1]}) · 그 아래 구간은 낮아짐`;
      const p = num(c, /2천\s*㎡\s*이상[^%]*?(\d+)%/) ?? num(c, /(\d+)%\s*이상/);
      return p ? `대지면적의 ${p}% 이상 (연면적 2천㎡ 이상)` : clip(first);
    }
    case "bld.openspace": return /^(오피스텔 안: 대상|대상 아님)/.test(first) ? clip(first.replace(/ \(오피스텔 바닥면적.*$/, ""), 70) : /5,000㎡|5천/.test(c) ? "업무시설(오피스텔) 5,000㎡ 이상이면 대상" : clip(first);
    case "bld.amenity": return /^LH 공고/.test(first) ? "경비실 50세대↑ · 관리사무소 150세대↑ · 커뮤니티 세대당 1.0㎡ (청년·신혼 100세대↑)" : clip(first, 70);
    case "bld.safety": return /^승강기/.test(first) ? clip(first.replace(/ · 직통계단.*$/, ""), 70) : "직통·피난계단, 6층 이상 승강기";
    case "bld.access": return "장애인 편의시설·전용주차 설치";
    case "bld.noise": return /65/.test(c) ? "실외 65dB 미만 (도시지역 실내 45dB 예외)" : clip(first);
    case "bld.green": return "녹색건축·ZEB 인증 대상 여부 확인";
    case "park.mech.ord": return /제한 없음/.test(c) ? "조례 제한 없음" : clip(first);
    case "park.mech.lh": {
      const note = row.note ?? "";
      if (/미적용|불가/.test(note) && /500m 초과/.test(note)) return "LH 기계식 불가 (역세권 500m 밖)";
      const req = L.find((l) => /허용 요건/.test(l));
      return clip(req ? req.replace("허용 요건: ", "허용: ") : first);
    }
    case "park.ordinance": return "용도별 부설주차장 기준";
    case "park.apartment": case "park.urban": case "park.officetel": {
      return clip(first, 64);
    }
    case "park.lh03": {
      if (/^(고령자형만|청년형·고령자형|고령자형은 입지)/.test(first)) return clip(first.replace(/\s*\(전용 29~30㎡ 미만·승강기 필수\)/, ""), 70) + " · 오피스텔은 시 확인";
      const note = row.note ?? "";
      return /청년형 미적용|미충족/.test(note) ? "0.3대/호 — 고령자형만 (청년형은 역 500m 밖)" : /충족|within/.test(note) ? "0.3대/호 — 청년·고령자형 (전용 30㎡ 미만)" : "조건 충족 시 0.3대/호 (전용 30㎡ 미만)";
    }
    case "lh.notice": return clip(first);
    case "lh.scale": return clip(L.join(" · ").replace(/전용\s*/g, ""), 60);
    case "lh.community": return "관리사무소·주차관리실 · 기계식 주차타워 위 세대 금지";
    case "lh.exclusions": {
      const bad = L.filter((l) => /^[①-⑳]\s*(해당|매입제외)/.test(l));
      const chk = L.filter((l) => /^[①-⑳]\s*(조건부|현장 확인)/.test(l));
      return bad.length ? `매입제외 해당 ${bad.length}건` : chk.length ? `해당 없음 · 확인 ${chk.length}건 (${chk.map((l) => l.slice(0, 1)).join("")})` : "해당 없음";
    }
    case "lh.guide": return "층고 2.8m · 50대↑ 램프 2차선 6m · 150호↑ 관리사무소 · 10% 변경 시 재심의";
    case "lh.key": {
      const d = c.match(/D-(\d+)/)?.[0];
      return [d ? `마감 ${d}` : "", /근린생활시설/.test(c) ? "근생 매입 안 함" : "", /사전컨설팅/.test(c) ? "사전컨설팅" : ""].filter(Boolean).join(" · ") || clip(first);
    }
  }
  return clip(first);
}

/** 비고 칸: 판정·거리 등 결론에 필요한 부분만 (자동 수집 안내 등 상투 문구 제외) */
export function noteLine(note: string, max = 90): string {
  const parts = note.replace(/^검토요망:\s*/, "").split(/\s+·\s+/).map((x) => x.trim())
    .filter((x) => x && !/자동 수집|내용 확인 후|근거 보기|가정값|자동 판독|원문에서|용도지역·용도에 해당하는 칸만/.test(x));
  const out = [...new Set(parts)].join(" · ");
  return out.length > max ? out.slice(0, max - 1) + "…" : out;
}
