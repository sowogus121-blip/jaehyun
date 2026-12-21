"use client";

import { useRef, useState } from "react";

export interface SyncInfo { state: "checking" | "unconfigured" | "need-password" | "syncing" | "ok" | "error"; message?: string; lastAt?: string }

/** 사이드바: 서버 저장 상태 · 비밀번호 · 전체 백업 */
export function SyncPanel({ info, onPassword, onSyncNow, onLogout, onExport, onImport }: {
  info: SyncInfo;
  onPassword: (pw: string) => void;
  onSyncNow: () => void;
  onLogout: () => void;
  onExport: () => void;
  onImport: (text: string) => void;
}) {
  const [pw, setPw] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const time = info.lastAt ? new Date(info.lastAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }) : "";
  const label = {
    checking: "서버 확인 중…",
    unconfigured: "서버 저장 미설정 · 이 브라우저에만 저장",
    "need-password": "서버 저장 · 비밀번호 입력",
    syncing: "서버와 맞추는 중…",
    ok: `서버 저장됨${time ? ` · ${time}` : ""}`,
    error: info.message ?? "서버 저장 오류",
  }[info.state];
  return <div className={`sync-panel sync-${info.state}`}>
    <div className="sync-status"><i />{label}</div>
    {info.state === "need-password" && <form className="sync-login" onSubmit={(e: { preventDefault: () => void }) => { e.preventDefault(); if (pw.trim()) { onPassword(pw.trim()); setPw(""); } }}>
      <input type="password" value={pw} placeholder="팀 비밀번호" onChange={(e: { target: { value: string } }) => setPw(e.target.value)} aria-label="서버 저장 비밀번호" />
      <button className="btn sm primary" type="submit">연결</button>
    </form>}
    {info.state === "need-password" && info.message && <small className="sync-msg">{info.message}</small>}
    {(info.state === "ok" || info.state === "error") && <div className="sync-actions">
      <button className="btn sm" onClick={onSyncNow}>지금 동기화</button>
      <button className="btn sm" onClick={onLogout} title="이 브라우저에서 비밀번호를 지웁니다">연결 해제</button>
    </div>}
    <div className="sync-actions">
      <button className="btn sm" onClick={onExport}>전체 백업</button>
      <button className="btn sm" onClick={() => fileRef.current?.click()}>백업 불러오기</button>
      <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={async (e: { target: HTMLInputElement }) => { const f = e.target.files?.[0]; if (f) onImport(await f.text()); e.target.value = ""; }} />
    </div>
  </div>;
}
