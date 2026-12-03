"use client";

import { useState } from "react";
import type { Project, ReviewRow, SourceRef } from "@/lib/review/types";
import { UNIT_WORD } from "@/lib/review/types";
import { FEASIBILITY_LABEL, summaryRows, type ScenarioResult } from "@/lib/massing/engine";
import { citeLine, fmtNum, offTopicArticle, resolveHighlights } from "@/lib/report/format";
import type { ExportBody } from "@/lib/report/export-types";
import { buildDetailedOverview, parkingRuleText } from "@/lib/report/detailed-overview";
import { Fold, LegalTable } from "./LegalView";
import { ComparisonTable, useResults } from "./MassingView";
import { Emph, Marked, Panel, downloadBlob } from "./ui";

export function exportPayload(project: Project, results: ScenarioResult[], kind: ExportBody["kind"]): ExportBody {
  return {
    kind, projectName: project.name, address: project.review?.location?.parcelAddress || project.site.address, reviewedAt: project.reviewedAt,
    rows: kind === "legal" ? project.rows : undefined,
    scenarios: kind === "summary" ? results.map((r) => ({
      name: r.scenario.name, feasibility: FEASIBILITY_LABEL[r.feasibility], summary: summaryRows(r),
      types: r.types.map((t) => ({ name: t.type.name, exclusive: t.exclusive, count: t.count, supplyArea: t.supplyArea, contractArea: t.contractArea })),
      formulas: r.formulas, notes: [...r.blockers, ...r.missing.map((m) => "근거 필요: " + m), ...r.conditions, ...r.warnings],
    })) : undefined,
  };
}

export function OutputView({ project, notify }: { project: Project; notify: (msg: string) => void }) {
  const { results } = useResults(project);
  const [busy, setBusy] = useState<string | null>(null);
  const [withAppendix, setWithAppendix] = useState(true);
  const [withFormulas, setWithFormulas] = useState(true);
  const [appendixMode, setAppendixMode] = useState<"text" | "image">("text");
  const [scope, setScope] = useState<"all" | "selected">("all");
  const [mode, setMode] = useState<"summary" | "full">("summary");
  const shown = scope === "all" ? results : results.filter((r) => r.scenario.id === project.selectedScenarioId);

  const excel = async (kind: ExportBody["kind"]) => {
    setBusy(kind);
    try {
      const res = await fetch("/api/export/xlsx", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(exportPayload(project, shown, kind)) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "엑셀 생성 실패");
      downloadBlob(await res.blob(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", `${kind === "legal" ? "법규검토표" : "건축개요표"}_${project.name}.xlsx`);
    } catch (e) { notify(e instanceof Error ? e.message : "엑셀 생성 실패"); }
    setBusy(null);
  };
  // 상세 개요표: 실무 양식(설계개요·층별 면적·타입별 면적·전체사업 면적개요), 대안마다 한 시트
  const detailed = async () => {
    setBusy("detailed");
    try {
      const sheets = shown.filter((r) => r.units > 0).map((r) => buildDetailedOverview(project, r, { parkingRule: parkingRuleText(project, r.scenario.use) }));
      if (!sheets.length) throw new Error("계산된 대안이 없습니다 (규모검토에서 수치 확정 필요)");
      const res = await fetch("/api/export/overview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sheets }) });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "개요표 생성 실패");
      downloadBlob(await res.blob(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", `상세개요표_${project.name}.xlsx`);
    } catch (e) { notify(e instanceof Error ? e.message : "개요표 생성 실패"); }
    setBusy(null);
  };
  const backup = () => downloadBlob(JSON.stringify({ app: "LH Plan Lab", exportedAt: new Date().toISOString(), project }, null, 2), "application/json", `${project.name}.lhplan.json`);

  return <div className="view output-view">
    <Panel title="결과 출력" sub="엑셀은 실무 법규검토표 양식(구분·내용·관련 법령·비고)으로 생성됩니다. PDF는 아래 미리보기를 그대로 인쇄합니다.">
      <div className="output-actions">
        <button className="btn primary" disabled={busy !== null} onClick={() => excel("legal")}>{busy === "legal" ? "생성 중…" : "엑셀 법규검토표"}</button>
        <button className="btn primary" disabled={busy !== null} onClick={() => excel("summary")}>{busy === "summary" ? "생성 중…" : "엑셀 건축개요표"}</button>
        <button className="btn primary" disabled={busy !== null} onClick={detailed} title="실무 개요표 양식(설계개요·층별/용도별 면적·타입별 면적·전체사업 면적개요) · 대안별 시트 · 산식 포함: 시트 오른쪽 노란 칸(근생·주차 1대당 면적·전용률 등)을 바꾸면 전체 재계산">{busy === "detailed" ? "생성 중…" : "엑셀 규모검토 개요표 (산식)"}</button>
        <div className="seg" role="group" aria-label="보고서 형식">
          <button className={`btn ${mode === "summary" ? "on" : ""}`} onClick={() => setMode("summary")} title="핵심만 · 긴 내용은 접힘(▾ 자세히로 펼침), 인쇄도 접힌 그대로">요약본</button>
          <button className={`btn ${mode === "full" ? "on" : ""}`} onClick={() => setMode("full")} title="모든 내용 펼침">상세본</button>
        </div>
        <button className="btn primary" onClick={() => window.print()}>PDF 검토보고서 (인쇄)</button>
        <button className="btn" onClick={backup}>프로젝트 JSON 백업</button>
        <span className="sep" />
        <label className="inline"><input type="checkbox" checked={withAppendix} onChange={(e: { target: { checked: boolean } }) => setWithAppendix(e.target.checked)} />근거 원문 부록 (형광펜)</label>
        {withAppendix && <select value={appendixMode} onChange={(e: { target: { value: string } }) => setAppendixMode(e.target.value as "text" | "image")} title="원본 이미지판: 공고문·별표 PDF가 있는 근거는 해당 쪽을 원본 그대로 싣고, 없으면 텍스트판으로 대체">
          <option value="text">부록: 텍스트판</option><option value="image">부록: 원본 이미지판</option></select>}
        <label className="inline"><input type="checkbox" checked={withFormulas} onChange={(e: { target: { checked: boolean } }) => setWithFormulas(e.target.checked)} />계산식</label>
        <select value={scope} onChange={(e: { target: { value: string } }) => setScope(e.target.value as "all" | "selected")}><option value="all">전체 대안</option><option value="selected">선택 대안만</option></select>
      </div>
    </Panel>
    <div className="report-preview"><Report project={project} results={shown} withAppendix={withAppendix} withFormulas={withFormulas} appendixMode={appendixMode} summary={mode === "summary"} /></div>
  </div>;
}

/** 원본 이미지판에 쓸 쪽 번호 (PDF 근거만) */
function originalPages(s: SourceRef): number[] {
  const pdf = s.pdfUrl ?? (s.url && /lhFile\.do|\.pdf($|\?)|flDownload|fileDown/i.test(s.url) ? s.url : undefined);
  if (!pdf) return [];
  const pages = s.page === undefined ? [] : Array.isArray(s.page) ? s.page : [s.page];
  return [...new Set(pages)].sort((a, b) => a - b).slice(0, 3);
}

function collectSources(rows: ReviewRow[]) {
  const seen = new Map<string, { source: SourceRef; rows: string[] }>();
  for (const row of rows) for (const s of row.sources) {
    if (!s.excerpt) continue;
    const key = s.title + "|" + (s.article ?? "") + "|" + s.excerpt.slice(0, 30);
    const label = row.sub ? `${row.group}·${row.sub}` : row.group;
    const entry = seen.get(key);
    if (entry) { entry.rows.push(label); entry.source.highlights = [...new Set([...(entry.source.highlights ?? []), ...(s.highlights ?? [])])]; }
    else seen.set(key, { source: { ...s }, rows: [label] });
  }
  return [...seen.values()];
}

export function Report({ project, results, withAppendix, withFormulas, appendixMode = "text", summary = false }: { project: Project; results: ScenarioResult[]; withAppendix: boolean; withFormulas: boolean; appendixMode?: "text" | "image"; summary?: boolean }) {
  const address = project.review?.location?.parcelAddress || project.site.address;
  const siteZones = [...new Set((project.review?.landUse ?? []).filter((l) => l.category === "용도지역").map((l) => l.name))];
  const siteDesignations = [...(project.review?.landUse ?? []).map((l) => l.name), ...(project.review?.siteFacts?.designations ?? []).map((d) => d.name)];
  const sources = collectSources(project.rows);
  const allRows = project.rows.filter((r) => r.content.trim() || r.status !== "missing");
  const key = allRows.find((r) => r.id === "summary.key");
  // 요약본: 핵심 요약은 맨 위 상자로, 표에서는 '해당 없음' 행 생략
  const rows = summary ? allRows.filter((r) => r.id !== "summary.key" && !/^(해당 없음|해당없음)/.test(r.content.trim())) : allRows;
  const date = new Date().toLocaleDateString("ko-KR");
  return <article className="report">
    <header className="report-head">
      <p className="kicker">LH 공공임대 법규 · 규모 검토</p>
      <h1>{project.name}</h1>
      <p>{address} · 검토일 {date}{project.reviewedAt ? ` · 공식자료 조회 ${new Date(project.reviewedAt).toLocaleDateString("ko-KR")}` : ""}</p>
    </header>
    {summary && <section className="report-section report-summary">
      <h2>핵심 요약</h2>
      {key && <div className="key-box">{key.content.split("\n").map((l, i) => <p key={i}><Emph text={l.replace(/^·\s*/, "").replace(/\s*\[→[^\]]*\]/g, "")} /></p>)}</div>}
      {results.length > 0 && <table className="grid-table compact"><thead><tr><th>대안</th><th>판정</th><th>호수</th><th>규모</th><th>용적률</th><th>주차</th></tr></thead>
        <tbody>{results.map((r) => <tr key={r.scenario.id}><td>{r.scenario.name}</td><td>{FEASIBILITY_LABEL[r.feasibility]}</td>
          <td>{r.units > 0 ? `${r.units}${UNIT_WORD[r.scenario.use]}` : "—"}</td>
          <td>{r.units > 0 ? `지하 ${r.floorsBelow}층 / 지상 ${r.floorsAbove}층` : "—"}</td>
          <td>{r.units > 0 ? `${fmtNum(r.plannedFar)}%` : "—"}</td>
          <td>{r.units > 0 ? `${r.parking.self + r.parking.mechanical}대${r.parking.mechanical ? ` (기계식 ${r.parking.mechanical})` : ""}` : "—"}</td></tr>)}</tbody></table>}
    </section>}
    <section className={`report-section ${summary ? "page-break" : ""}`}>
      <h2>1. 법규검토</h2>
      <LegalTable rows={rows} print fold={summary} />
      <p className="report-note">※ 붉은 글씨는 적용 수치. "원문 대조 필요"로 표시된 항목은 공식 원문으로 최종 확인이 필요한 후보값이며 규모 산정에 반영하지 않았습니다.</p>
    </section>
    <section className="report-section page-break">
      <h2>2. 건축개요 (개략)</h2>
      <ComparisonTable results={results} print />
      {results.map((r) => <div key={r.scenario.id} className="report-scenario">
        <h3>{r.scenario.name} — {FEASIBILITY_LABEL[r.feasibility]}</h3>
        {r.units > 0 && <table className="grid-table compact"><thead><tr><th>타입</th><th>전용(㎡)</th><th>{UNIT_WORD[r.scenario.use]}수</th><th>계약면적(㎡)</th></tr></thead>
          <tbody>{r.types.map((t) => <tr key={t.type.id}><td>{t.type.name}</td><td>{fmtNum(t.exclusive)}</td><td>{t.count}</td><td>{fmtNum(t.contractArea)}</td></tr>)}</tbody></table>}
        {(r.blockers.length + r.missing.length + r.conditions.length) > 0 && <ul className="report-list">
          {r.blockers.map((x) => <li key={x}>불가: {summary ? <Fold text={x} keep={1} max={90} /> : x}</li>)}{r.missing.map((x) => <li key={x}>근거 필요: {x}</li>)}
          {r.conditions.map((x) => <li key={x} className={x.startsWith("검토요망") ? "review" : undefined}>{x.startsWith("검토요망") ? "" : "조건: "}{summary ? <Fold text={x} keep={1} max={90} /> : x}</li>)}
        </ul>}
        {withFormulas && r.formulas.length > 0 && (summary
          ? <details className="formulas-fold"><summary>계산식 보기 ({r.formulas.length}줄)</summary><ol className="formulas">{r.formulas.map((f) => <li key={f}>{f}</li>)}</ol></details>
          : <ol className="formulas">{r.formulas.map((f) => <li key={f}>{f}</li>)}</ol>)}
      </div>)}
      <p className="report-note">※ 설계도서가 없는 상태의 개략 검토값입니다. 배치·일조·인동거리·소방활동공간 검토 후 변동될 수 있습니다.</p>
    </section>
    {withAppendix && sources.length > 0 && <section className="report-section page-break appendix">
      <h2>부록. 근거 법령 발췌</h2>
      {sources.map(({ source: s, rows: used }, i) => <div className="appendix-item" key={i}>
        <h3>[{i + 1}] {citeLine(s)}</h3>
        <p className="appendix-meta">관련 항목: {used.join(", ")}{s.url ? <> · <a href={s.url}>{s.url}</a></> : null}</p>
        {!s.verbatim && <p className="appendix-flag">요지 (원문 대조 필요)</p>}
        {appendixMode === "image" && originalPages(s).length > 0
          ? <div className="appendix-original">
              {originalPages(s).map((p) => <figure key={p}><img src={`/api/source-image?url=${encodeURIComponent(s.pdfUrl ?? s.url!)}&page=${p}`} alt={`${s.title} ${p}쪽 원본`} loading="lazy"
                onError={(e: { currentTarget: { closest: (sel: string) => HTMLElement | null } }) => { const f = e.currentTarget.closest("figure"); if (f) f.classList.add("img-failed"); }} />
                <figcaption>원본 {p}쪽 · 이미지가 보이지 않으면 아래 텍스트판 참조</figcaption></figure>)}
              {resolveHighlights(s.excerpt ?? "", offTopicArticle(citeLine(s) + " " + (s.excerpt ?? "").slice(0, 40), siteDesignations) ? [] : s.highlights, siteZones, siteDesignations).length > 0 && <ul className="appendix-keys">{resolveHighlights(s.excerpt ?? "", offTopicArticle(citeLine(s) + " " + (s.excerpt ?? "").slice(0, 40), siteDesignations) ? [] : s.highlights, siteZones, siteDesignations).map((h) => <li key={h}><mark>{h}</mark></li>)}</ul>}
            </div>
          : <blockquote><Marked text={s.excerpt ?? ""} highlights={offTopicArticle(citeLine(s) + " " + (s.excerpt ?? "").slice(0, 40), siteDesignations) ? [] : s.highlights} zones={siteZones} designations={siteDesignations} sentences /></blockquote>}
      </div>)}
    </section>}
  </article>;
}
