"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Project } from "@/lib/review/types";
import type { SiteReviewResult, UploadedDocument } from "@/lib/types";
import { applyReview, duplicateProject, importProjectJson, loadProjects, newProject, rebuildRows, saveProjects } from "@/lib/project/store";
import { resolvePlanDecision, serverBackend } from "@/lib/review/plan-decision";
import { browserBackend, browserCanReachEum } from "@/lib/review/plan-decision-browser";
import { fetchEumDesignationText } from "@/lib/review/eum-shared";
import { ProjectsView, type NewProjectForm } from "./components/ProjectsView";
import { LegalView } from "./components/LegalView";
import { MassingView } from "./components/MassingView";
import { OutputView } from "./components/OutputView";
import { WorklogView } from "./components/WorklogView";
import { loadWorklog, saveWorklog, type WorkEntry } from "@/lib/worklog";
import { SyncPanel, type SyncInfo } from "./components/SyncPanel";
import { DELETED_KEY, SYNC_KEY_STORAGE, SYNC_SIG_KEY, WORKLOG_META_KEY, backupJson, fetchSyncStatus, mergeById, parseBackup, sameWorklog, syncOnce, type Stamps } from "@/lib/project/sync";
import { downloadBlob } from "./components/ui";

type View = "projects" | "legal" | "massing" | "output" | "worklog";
const NAV: Array<{ id: View; no: string; label: string; sub: string }> = [
  { id: "projects", no: "①", label: "프로젝트", sub: "목록·새 검토" },
  { id: "legal", no: "②", label: "법규검토", sub: "법규검토표·원문" },
  { id: "massing", no: "③", label: "규모검토", sub: "대안·건축개요" },
  { id: "output", no: "④", label: "결과 출력", sub: "엑셀·PDF·JSON" },
  { id: "worklog", no: "⑤", label: "업무일지", sub: "날짜별 진행 기록" },
];

/** 토지이음 결정고시 확인: 브라우저에서 직접(우선) → 안 되면 서버 경유 */
async function runPlanDecision(address: string, names: string[]) {
  const post = async (body: Record<string, unknown>) => (await fetch("/api/plan-decision", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
  const direct = await browserCanReachEum();
  const first = await resolvePlanDecision(direct ? browserBackend : serverBackend(post), address, names);
  if (first.status === "error" && direct) return resolvePlanDecision(serverBackend(post), address, names);
  return first;
}
if (typeof window !== "undefined") (window as unknown as { __planDecision?: typeof runPlanDecision }).__planDecision = runPlanDecision;

export default function Home() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [view, setView] = useState<View>("projects");
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [worklog, setWorklogState] = useState<WorkEntry[]>([]);
  const [sync, setSync] = useState<SyncInfo>({ state: "checking" });
  const [syncPw, setSyncPw] = useState<string | null>(null);
  const syncing = useRef(false);
  const again = useRef(false);
  const readJson = <T,>(k: string, d: T): T => { try { const v = JSON.parse(window.localStorage.getItem(k) ?? "null"); return v ?? d; } catch { return d; } };
  const writeJson = (k: string, v: unknown) => { try { window.localStorage.setItem(k, JSON.stringify(v)); } catch { /* 저장 공간 부족 */ } };
  /** 업무일지 변경: 지운 항목은 삭제 시각을 남겨 다른 컴퓨터에도 반영 */
  const setWorklog = (next: WorkEntry[] | ((l: WorkEntry[]) => WorkEntry[])) => setWorklogState((prev) => {
    const list = typeof next === "function" ? next(prev) : next;
    const now = new Date().toISOString();
    const meta = readJson<{ deleted: Stamps; updatedAt: string }>(WORKLOG_META_KEY, { deleted: {}, updatedAt: "" });
    for (const e of prev) if (!list.some((x) => x.id === e.id)) meta.deleted[e.id] = now;
    meta.updatedAt = now;
    writeJson(WORKLOG_META_KEY, meta);
    return list;
  });
  const deleteProject = (id: string) => {
    const del = readJson<Stamps>(DELETED_KEY, {}); del[id] = new Date().toISOString(); writeJson(DELETED_KEY, del);
    setProjects((list) => list.filter((x) => x.id !== id));
  };

  useEffect(() => {
    setProjects(loadProjects(window.localStorage));
    setWorklogState(loadWorklog(window.localStorage));
    setLoaded(true);
    setSyncPw(window.localStorage.getItem(SYNC_KEY_STORAGE));
    // 과거 버전이 브라우저에 남긴 API 키 흔적 제거 (키는 서버 환경변수에서만 사용)
    for (const k of ["lh-plan-vworld-key", "lh-plan-law-oc"]) { window.localStorage.removeItem(k); window.sessionStorage.removeItem(k); }
  }, []);
  useEffect(() => {
    if (!loaded) return;
    try { saveProjects(window.localStorage, projects); }
    catch { setToast("브라우저 저장 공간이 부족합니다. JSON 백업 후 오래된 프로젝트를 정리하세요."); }
  }, [projects, loaded]);
  useEffect(() => { if (loaded) { try { saveWorklog(window.localStorage, worklog); } catch { /* 저장 공간 부족 */ } } }, [worklog, loaded]);
  /** 서버와 맞추기: 받을 것은 받고 보낼 것은 보낸다 (같은 프로젝트는 늦게 고친 쪽) */
  const runSync = useCallback(async (pw: string, quiet = true) => {
    if (syncing.current) { again.current = true; return; }
    syncing.current = true;
    setSync((s) => ({ ...s, state: "syncing" }));
    try {
      const local = loadProjects(window.localStorage);
      const meta = readJson<{ deleted: Stamps; updatedAt: string }>(WORKLOG_META_KEY, { deleted: {}, updatedAt: "" });
      const r = await syncOnce(pw, local, readJson<Stamps>(DELETED_KEY, {}), { entries: loadWorklog(window.localStorage), deleted: meta.deleted, updatedAt: meta.updatedAt || "1970" }, readJson<Stamps>(SYNC_SIG_KEY, {}));
      writeJson(DELETED_KEY, r.localDeleted);
      writeJson(SYNC_SIG_KEY, r.sigs);
      writeJson(WORKLOG_META_KEY, { deleted: r.worklog.deleted, updatedAt: r.worklog.updatedAt });
      // 동기화하는 동안 고친 내용은 살리고(늦게 고친 쪽), 받은 것·지운 것만 반영
      if (r.pulled || r.dropped || local.some((p, i) => r.projects[i]?.updatedAt !== p.updatedAt) || r.projects.length !== local.length) {
        const keep = new Set(r.projects.map((p) => p.id)), had = new Set(local.map((p) => p.id));
        setProjects((cur) => mergeById(cur.filter((p) => keep.has(p.id) || !had.has(p.id)), r.projects));
      }
      setWorklogState((cur) => {
        const next = mergeById(cur.filter((e) => !(r.worklog.deleted[e.id] && r.worklog.deleted[e.id] >= e.updatedAt)), r.worklog.entries);
        return sameWorklog(cur, next) ? cur : next;
      });
      setSync({ state: "ok", lastAt: new Date().toISOString() });
      if (!quiet || r.pulled) setToast(`서버 동기화 완료 · 받음 ${r.pulled} · 보냄 ${r.pushed}${r.dropped ? ` · 삭제 반영 ${r.dropped}` : ""}`);
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 401) { window.localStorage.removeItem(SYNC_KEY_STORAGE); setSyncPw(null); setSync({ state: "need-password", message: "비밀번호가 맞지 않습니다." }); }
      else if (status === 503) setSync({ state: "unconfigured" });
      else setSync({ state: "error", message: e instanceof Error ? e.message : "서버 저장 오류" });
    }
    syncing.current = false;
    if (again.current) { again.current = false; void runSync(pw); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 처음 열 때: 서버 설정 여부 확인 후 동기화
  useEffect(() => {
    if (!loaded) return;
    let off = false;
    fetchSyncStatus().then((st) => {
      if (off) return;
      if (!st.configured) { setSync({ state: "unconfigured" }); return; }
      if (!syncPw) { setSync((cur) => (cur.state === "need-password" && cur.message ? cur : { state: "need-password" })); return; }
      void runSync(syncPw);
    }).catch(() => { if (!off) setSync({ state: "error", message: "서버에 연결할 수 없습니다." }); });
    return () => { off = true; };
  }, [loaded, syncPw, runSync]);

  // 고칠 때마다 잠시 뒤 서버에 저장
  useEffect(() => {
    if (!loaded || !syncPw || sync.state === "unconfigured" || sync.state === "need-password") return;
    const t = setTimeout(() => void runSync(syncPw), 2500);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects, worklog]);

  const exportAll = () => downloadBlob(backupJson(projects, worklog), "application/json", `LH-Plan-Lab_전체백업_${new Date().toISOString().slice(0, 10)}.json`);
  const importAll = (text: string) => {
    try {
      const b = parseBackup(text);
      setProjects((list) => mergeById(list, b.projects));
      setWorklog((list) => mergeById(list, b.worklog));
      setToast(`백업 불러오기 완료 · 프로젝트 ${b.projects.length}건 · 업무일지 ${b.worklog.length}건 (같은 항목은 최신 것 유지)`);
    } catch (e) { setToast(e instanceof Error ? e.message : "백업 불러오기 실패"); }
  };

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 5000); return () => clearTimeout(t); }, [toast]);

  const project = useMemo(() => projects.find((p) => p.id === currentId) ?? null, [projects, currentId]);
  const upsert = (p: Project) => setProjects((list) => list.some((x) => x.id === p.id) ? list.map((x) => (x.id === p.id ? { ...p, updatedAt: new Date().toISOString() } : x)) : [p, ...list]);
  const change = (p: Project, rebuild = false) => upsert(rebuild ? rebuildRows(p) : p);

  const runReview = async (p: Project) => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/site-review", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: p.site.address, parcelAddresses: p.site.extraParcels, businessMode: p.site.business === "lh-purchase" ? "purchase" : "other", lhSupplyType: p.site.supplies[0] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "공식자료 조회 실패");
      setProjects((list) => list.map((x) => (x.id === p.id ? applyReview(x, data as SiteReviewResult) : x)));
      setToast("공식자료 조회 완료 · 법규검토표를 갱신했습니다. 검토자 수정 행은 유지됩니다.");
      // 지구단위계획·산업단지 대상지: 토지이음 결정고시를 최신순으로 확인해 가구·획지와 건축물 결정내용을 적용
      const review = data as SiteReviewResult;
      // 군사 고도제한 상세(위탁고도 등)는 토지이음 원문에만 있음: 서버가 못 가져왔으면 브라우저에서 직접 읽는다
      if (!review.eumDesignationText && review.parcel?.pnu && (review.siteFacts?.designations ?? []).some((d) => /대공방어|비행안전/.test(d.name))) {
        const text = await fetchEumDesignationText(review.parcel.pnu).catch(() => null);
        if (text) { review.eumDesignationText = text; setProjects((list) => list.map((x) => (x.id === p.id && x.review ? rebuildRows({ ...x, review: { ...x.review, eumDesignationText: text } }) : x))); }
      }
      const names = [...(review.siteFacts?.designations ?? []).map((d) => d.name), ...(review.landUse ?? []).map((l) => l.name)];
      if (names.some((n) => /지구단위|산업단지|택지개발|도시개발/.test(n))) {
        setToast("결정고시 최신순 확인 중… (토지이음)");
        const address = review.location?.parcelAddress || p.site.address;
        const decision = await runPlanDecision(address, names);
        setProjects((list) => list.map((x) => (x.id === p.id && x.review ? rebuildRows({ ...x, review: { ...x.review, planDecision: decision } }) : x)));
        setToast(decision.status === "resolved"
          ? `결정고시 적용: ${decision.rule!.gosi.gosiNo} (${decision.parcel!.label}) · 고시 ${decision.checked.length}건 확인`
          : decision.status === "parcel-only" ? `가구·획지 확인(${decision.parcel!.gosi.gosiNo}) · 건축물 결정내용은 확인한 고시 ${decision.checked.length}건에 없음`
          : `결정고시에서 이 지번을 찾지 못함 (확인 ${decision.checked.length}건${decision.error ? " · " + decision.error : ""})`);
      }
    } catch (e) {
      setToast(e instanceof Error ? e.message : "공식자료 조회 실패");
    }
    setRefreshing(false);
  };

  const create = (form: NewProjectForm) => {
    let p = newProject({ address: form.address, extraParcels: form.extraParcels, siteAreaOverride: form.siteArea, business: form.business, uses: form.uses, supplies: form.supplies, blockNo: form.blockNo?.trim() || undefined }, form.name);
    if (form.types.length) p = { ...p, scenarios: p.scenarios.map((s) => ({ ...s, types: form.types.map((t) => ({ ...t })) })) };
    upsert(p);
    setCurrentId(p.id);
    setView("legal");
    void runReview(p);
  };

  const upload = async (files: File[]) => {
    if (!project) return;
    const pending: UploadedDocument[] = files.map((f) => ({ id: "doc-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: f.name, size: f.size, category: "검토자료", sourceAddress: project.site.address, status: "analyzing", uploadedAt: new Date().toISOString() }));
    upsert({ ...project, documents: [...project.documents, ...pending] });
    const done = await Promise.all(files.map(async (file, i) => {
      const form = new FormData(); form.append("file", file);
      try {
        const res = await fetch("/api/documents/analyze", { method: "POST", body: form });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "분석 실패");
        return { ...pending[i], status: "analyzed" as const, analysis: data.analysis };
      } catch (e) { return { ...pending[i], status: "failed" as const, error: e instanceof Error ? e.message : "분석 실패" }; }
    }));
    setProjects((list) => list.map((x) => x.id === project.id ? { ...x, documents: x.documents.map((d) => done.find((n) => n.id === d.id) ?? d) } : x));
    setToast(`문서 ${done.filter((d) => d.status === "analyzed").length}/${done.length}건 분석 완료 · 추출값은 후보로만 표시됩니다.`);
  };

  const free = (v: View) => v === "projects" || v === "worklog";
  const go = (v: View) => { if (!free(v) && !project) return; setView(v); };

  return <div className="app">
    <aside className="side">
      <div className="brand"><b>LH Plan Lab</b><small>법규검토 · 규모검토</small></div>
      <nav>{NAV.map((n) => <button key={n.id} className={`${view === n.id ? "active" : ""}`} disabled={!free(n.id) && !project} onClick={() => go(n.id)}>
        <span className="no">{n.no}</span><span><b>{n.label}</b><small>{n.sub}</small></span>
        {project && n.id === "legal" && <i className={`dot ${project.legalDone ? "done" : ""}`} />}
        {project && n.id === "massing" && <i className={`dot ${project.massingDone ? "done" : ""}`} />}
      </button>)}</nav>
      {project && <div className="side-project"><small>현재 프로젝트</small><b>{project.name}</b><span>{project.site.address}</span>
        <input className="rename" value={project.name} onChange={(e: { target: { value: string } }) => upsert({ ...project, name: e.target.value })} aria-label="프로젝트명" />
      </div>}
      <p className="side-foot">법규 수치는 공식 원문 확인 또는 검토자 입력 행만 계산에 사용합니다.</p>
      <SyncPanel info={sync}
        onPassword={(pw) => { window.localStorage.setItem(SYNC_KEY_STORAGE, pw); setSyncPw(pw); }}
        onSyncNow={() => { if (syncPw) void runSync(syncPw, false); }}
        onLogout={() => { window.localStorage.removeItem(SYNC_KEY_STORAGE); setSyncPw(null); setSync({ state: "need-password" }); }}
        onExport={exportAll} onImport={importAll} />
    </aside>
    <main className="main">
      {view === "projects" && <ProjectsView projects={projects} busy={refreshing}
        onOpen={(id) => { setCurrentId(id); setView("legal"); }}
        onCreate={create}
        onDuplicate={(id) => { const p = projects.find((x) => x.id === id); if (p) upsert(duplicateProject(p)); }}
        onDelete={(id) => { deleteProject(id); if (currentId === id) setCurrentId(null); }}
        onImport={(text) => { try { const p = importProjectJson(text); upsert(p); setCurrentId(p.id); setView("legal"); setToast("프로젝트를 불러왔습니다."); } catch (e) { setToast(e instanceof Error ? e.message : "불러오기 실패"); } }} />}
      {view === "legal" && project && <LegalView project={project} onChange={change} refreshing={refreshing} onRefresh={(next?: Project) => runReview(next ?? project)} onUpload={upload} />}
      {view === "massing" && project && <MassingView project={project} onChange={(p) => {
        // 규모검토에서 새 용도(예: 도시형생활주택) 대안을 만들면 법규검토 대상 용도에도 넣고 행(주차기준 등)을 다시 만든다.
        const extra = [...new Set(p.scenarios.map((s) => s.use))].filter((u) => !p.site.uses.includes(u));
        change(extra.length ? { ...p, site: { ...p.site, uses: [...p.site.uses, ...extra] } } : p, extra.length > 0);
      }} onGoLegal={() => setView("legal")} />}
      {view === "output" && project && <OutputView project={project} notify={setToast} />}
      {view === "worklog" && <WorklogView entries={worklog} onChange={setWorklog} projects={projects} current={project} />}
    </main>
    {toast && <div className="toast" role="status">{toast}</div>}
  </div>;
}
