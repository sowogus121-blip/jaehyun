/**
 * 서버 저장(동기화): 브라우저 저장본과 서버 저장본을 프로젝트·업무일지 단위로 맞춘다.
 * 같은 프로젝트는 updatedAt이 늦은 쪽이 이긴다. 삭제는 삭제 시각을 남겨 다른 컴퓨터에도 반영한다.
 */
import type { Project } from "../review/types";
import { WORK_STAGES, WORK_STATUS, type WorkEntry, type WorkStage, type WorkStatus } from "../worklog";

export const SYNC_KEY_STORAGE = "lh-plan-lab:sync-password";
export const DELETED_KEY = "lh-plan-lab:v2:deleted";
export const WORKLOG_META_KEY = "lh-plan-lab:v1:worklog-meta";
export const SYNC_SIG_KEY = "lh-plan-lab:v2:sync-sig";

export type Stamps = Record<string, string>;
export interface WorklogDoc { entries: WorkEntry[]; deleted: Stamps; updatedAt: string }

export const projectSig = (p: Project) => `${p.updatedAt}|${JSON.stringify(p).length}`;

/** 무엇을 받고, 보내고, 지울지 */
export function planProjects(local: Project[], localDeleted: Stamps, remoteIndex: Stamps, remoteDeleted: Stamps) {
  const pull: string[] = [], push: string[] = [], drop: string[] = [];
  const localById = new Map(local.map((p) => [p.id, p]));
  for (const p of local) {
    const r = remoteIndex[p.id];
    const gone = remoteDeleted[p.id];
    if (gone && gone >= p.updatedAt && !r) { drop.push(p.id); continue; }
    if (!r || p.updatedAt > r) push.push(p.id);
    else if (r > p.updatedAt) pull.push(p.id);
  }
  for (const [id, at] of Object.entries(remoteIndex)) {
    if (localById.has(id)) continue;
    if (localDeleted[id] && localDeleted[id] >= at) continue; // 여기서 지운 뒤 서버에 아직 반영 안 됨
    pull.push(id);
  }
  const deleteOnServer: Stamps = {};
  for (const [id, at] of Object.entries(localDeleted)) if (remoteIndex[id] && remoteIndex[id] <= at) deleteOnServer[id] = at;
  return { pull, push, drop, deleteOnServer };
}

/** 업무일지 합치기: 항목 id별로 늦게 고친 쪽, 삭제 시각이 더 늦으면 삭제 */
export function mergeWorklog(local: WorklogDoc, remote: WorklogDoc | null): WorklogDoc {
  if (!remote) return local;
  const deleted: Stamps = { ...remote.deleted };
  for (const [id, at] of Object.entries(local.deleted)) if (!deleted[id] || deleted[id] < at) deleted[id] = at;
  const byId = new Map<string, WorkEntry>();
  for (const e of [...remote.entries, ...local.entries]) {
    const cur = byId.get(e.id);
    if (!cur || (e.updatedAt ?? "") > (cur.updatedAt ?? "")) byId.set(e.id, e);
  }
  const entries = [...byId.values()].filter((e) => !(deleted[e.id] && deleted[e.id] >= (e.updatedAt ?? "")));
  const updatedAt = local.updatedAt > remote.updatedAt ? local.updatedAt : remote.updatedAt;
  return { entries, deleted, updatedAt };
}

export function sameWorklog(a: WorkEntry[], b: WorkEntry[]) {
  if (a.length !== b.length) return false;
  const m = new Map(a.map((e) => [e.id, e.updatedAt]));
  return b.every((e) => m.get(e.id) === e.updatedAt);
}

/* ---------- 서버 호출 ---------- */
export interface SyncStatus { configured: boolean; store: boolean; password: boolean }

async function call<T>(password: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch("/api/sync", {
    method: init?.method ?? "GET",
    headers: { "Content-Type": "application/json", "x-lab-password": encodeURIComponent(password.trim()) },
    body: init?.body ? JSON.stringify(init.body) : undefined,
    cache: "no-store",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const err = new Error((data as { error?: string }).error || `서버 저장 오류 (${res.status})`) as Error & { status?: number }; err.status = res.status; throw err; }
  return data as T;
}

export async function fetchSyncStatus(): Promise<SyncStatus> {
  const res = await fetch("/api/sync?status=1", { cache: "no-store" });
  return res.json();
}

export interface SyncResult { projects: Project[]; worklog: WorklogDoc; localDeleted: Stamps; pulled: number; pushed: number; dropped: number }

/** 한 번 맞추기. 보낼 때는 요청 하나가 너무 커지지 않게 나눈다. */
export async function syncOnce(password: string, local: Project[], localDeleted: Stamps, localWorklog: WorklogDoc, sigs: Stamps): Promise<SyncResult & { sigs: Stamps }> {
  const remote = await call<{ index: Stamps; deleted: Stamps; worklog: WorklogDoc | null }>(password);
  // 날짜를 안 바꾸고 고친 프로젝트(문서 분석 결과 등)도 보내도록, 마지막으로 맞춘 뒤 내용이 바뀌었으면 시각을 올린다
  const now = new Date().toISOString();
  let projects = local.map((p) => (sigs[p.id] && sigs[p.id] !== projectSig(p) && remote.index[p.id] && remote.index[p.id] >= p.updatedAt ? { ...p, updatedAt: now } : p));
  const plan = planProjects(projects, localDeleted, remote.index, remote.deleted);
  let pulled: Project[] = [];
  for (let i = 0; i < plan.pull.length; i += 40) {
    const r = await call<{ projects: Project[] }>(password, { method: "POST", body: { action: "get", ids: plan.pull.slice(i, i + 40) } });
    pulled = pulled.concat(r.projects);
  }
  const toPush = projects.filter((p) => plan.push.includes(p.id));
  const mergedLog = mergeWorklog(localWorklog, remote.worklog);
  const batches: Project[][] = [];
  let cur: Project[] = [], size = 0;
  for (const p of toPush) {
    const n = JSON.stringify(p).length;
    if (cur.length && size + n > 3_000_000) { batches.push(cur); cur = []; size = 0; }
    cur.push(p); size += n;
  }
  if (cur.length) batches.push(cur);
  const logChanged = !remote.worklog || !sameWorklog(mergedLog.entries, remote.worklog.entries);
  if (!batches.length && (Object.keys(plan.deleteOnServer).length || logChanged)) batches.push([]);
  for (let i = 0; i < batches.length; i++) {
    await call(password, { method: "POST", body: { action: "put", projects: batches[i], deleted: i === 0 ? plan.deleteOnServer : {}, worklog: i === 0 && logChanged ? mergedLog : undefined } });
  }
  const pulledById = new Map(pulled.map((p) => [p.id, p]));
  projects = [
    ...projects.filter((p) => !plan.drop.includes(p.id)).map((p) => pulledById.get(p.id) ?? p),
    ...pulled.filter((p) => !projects.some((x) => x.id === p.id)),
  ];
  const nextDeleted: Stamps = {};
  for (const [id, at] of Object.entries(localDeleted)) if (!plan.deleteOnServer[id] && !remote.deleted[id]) nextDeleted[id] = at;
  const nextSigs: Stamps = {};
  for (const p of projects) nextSigs[p.id] = projectSig(p);
  return { projects, worklog: mergedLog, localDeleted: nextDeleted, pulled: pulled.length, pushed: toPush.length, dropped: plan.drop.length, sigs: nextSigs };
}

/* ---------- 전체 백업 ---------- */
export function backupJson(projects: Project[], worklog: WorkEntry[]) {
  return JSON.stringify({ kind: "lh-plan-lab-backup", version: 1, exportedAt: new Date().toISOString(), projects, worklog }, null, 0);
}

export function parseBackup(text: string): { projects: Project[]; worklog: WorkEntry[] } {
  const d = JSON.parse(text);
  if (d?.kind !== "lh-plan-lab-backup" || !Array.isArray(d.projects)) throw new Error("LH Plan Lab 전체 백업 파일이 아닙니다.");
  return { projects: d.projects.filter((p: Project) => p?.schema === 2 && p.id), worklog: Array.isArray(d.worklog) ? d.worklog : [] };
}

/** 같은 id는 늦게 고친 쪽 */
export function mergeById<T extends { id: string; updatedAt: string }>(a: T[], b: T[]): T[] {
  const m = new Map<string, T>();
  for (const x of [...a, ...b]) { const c = m.get(x.id); if (!c || x.updatedAt > c.updatedAt) m.set(x.id, x); }
  return [...m.values()];
}

/* ---------- 업무일지 CSV 가져오기 (내보내기와 같은 열) ---------- */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^\uFEFF/, "");
  const rows: string[][] = []; let row: string[] = []; let f = ""; let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; continue; }
    if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && s[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((v) => v.trim()));
}

function normDate(v: string) {
  const m = v.trim().match(/(\d{4})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` : "";
}

export function worklogFromCsv(text: string, projects: Pick<Project, "id" | "name">[]): WorkEntry[] {
  const rows = parseCsv(text);
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim());
  const col = (name: string) => head.indexOf(name);
  const iDate = col("날짜"), iName = col("프로젝트");
  if (iDate < 0 || iName < 0) throw new Error("업무일지 CSV 형식이 아닙니다 (날짜·프로젝트 열 필요).");
  const get = (r: string[], name: string) => { const i = col(name); return i >= 0 ? (r[i] ?? "").trim() : ""; };
  const statusByLabel = Object.fromEntries(Object.entries(WORK_STATUS).map(([k, v]) => [v.label, k])) as Record<string, WorkStatus>;
  const now = new Date().toISOString();
  return rows.slice(1).map((r, n) => {
    const date = normDate(get(r, "날짜"));
    const projectName = get(r, "프로젝트");
    if (!date || !projectName) return null;
    const stageText = get(r, "단계");
    const stage: WorkStage = (WORK_STAGES as readonly string[]).includes(stageText) ? stageText as WorkStage : "기타";
    const status: WorkStatus = statusByLabel[get(r, "상태")] ?? "progress";
    const p = projects.find((x) => x.name.replace(/\s/g, "") === projectName.replace(/\s/g, ""));
    const e: WorkEntry = {
      id: `w-csv-${date}-${n}-${projectName}`.replace(/\s+/g, ""),
      date, projectName, projectId: p?.id, address: get(r, "주소") || undefined, stage, status,
      reason: get(r, "사유") || undefined, content: get(r, "진행사항"), next: get(r, "다음 할 일") || undefined,
      createdAt: now, updatedAt: now,
    };
    return e;
  }).filter((e): e is WorkEntry => e !== null);
}
