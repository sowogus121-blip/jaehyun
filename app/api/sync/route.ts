import { NextResponse } from "next/server";
import { timingSafeEqual, createHash } from "node:crypto";
import { hashToObject, kv, kvConfigured, kvPipeline } from "../../../lib/server/kv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * 프로젝트·업무일지 서버 저장 (팀 비밀번호 방식)
 * - lab:pidx  (hash) 프로젝트 id → updatedAt
 * - lab:p:<id> (string) 프로젝트 JSON
 * - lab:del   (hash) 삭제한 프로젝트 id → 삭제 시각
 * - lab:worklog (string) { entries, deleted, updatedAt }
 */
const P = (id: string) => `lab:p:${id}`;
const MAX_BODY = 4_000_000;

function status() {
  const kvOk = kvConfigured();
  const pwOk = Boolean(process.env.LAB_SYNC_PASSWORD);
  return { configured: kvOk && pwOk, store: kvOk, password: pwOk };
}

function authorized(req: Request) {
  // 앞뒤 공백·줄바꿈은 무시 (환경변수에 붙여넣을 때 흔히 섞임)
  const expected = process.env.LAB_SYNC_PASSWORD?.trim();
  const raw = req.headers.get("x-lab-password") ?? "";
  let given = raw;
  try { given = decodeURIComponent(raw); } catch { /* 인코딩 안 된 값 */ }
  given = given.trim();
  if (!expected) return false;
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function deny(req: Request) {
  const s = status();
  if (!s.configured) return NextResponse.json({ error: "서버 저장이 아직 설정되지 않았습니다.", ...s }, { status: 503 });
  if (!authorized(req)) return NextResponse.json({ error: "비밀번호가 맞지 않습니다.", ...s }, { status: 401 });
  return null;
}

/** 상태(인증 불필요) 또는 목록(인증 필요) */
export async function GET(req: Request) {
  const url = new URL(req.url);
  if (url.searchParams.get("status")) return NextResponse.json(status());
  const d = deny(req); if (d) return d;
  try {
    const [idx, del, wl] = await kvPipeline([["HGETALL", "lab:pidx"], ["HGETALL", "lab:del"], ["GET", "lab:worklog"]]);
    return NextResponse.json({ index: hashToObject(idx), deleted: hashToObject(del), worklog: typeof wl === "string" ? JSON.parse(wl) : null });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "저장소 오류" }, { status: 502 });
  }
}

interface PutBody {
  action: "get" | "put";
  ids?: string[];
  projects?: Array<{ id: string; updatedAt: string }>;
  deleted?: Record<string, string>;
  worklog?: { entries: unknown[]; deleted?: Record<string, string>; updatedAt: string };
}

export async function POST(req: Request) {
  const d = deny(req); if (d) return d;
  const text = await req.text();
  if (text.length > MAX_BODY) return NextResponse.json({ error: "한 번에 보내는 양이 너무 큽니다." }, { status: 413 });
  let body: PutBody;
  try { body = JSON.parse(text); } catch { return NextResponse.json({ error: "형식 오류" }, { status: 400 }); }
  try {
    if (body.action === "get") {
      const ids = (body.ids ?? []).filter((x) => typeof x === "string").slice(0, 200);
      if (!ids.length) return NextResponse.json({ projects: [] });
      const values = (await kv(["MGET", ...ids.map(P)])) as Array<string | null>;
      return NextResponse.json({ projects: values.filter((v): v is string => typeof v === "string").map((v) => JSON.parse(v)) });
    }
    if (body.action === "put") {
      const idx = hashToObject(await kv(["HGETALL", "lab:pidx"]));
      const cmds: (string | number)[][] = [];
      const saved: string[] = [];
      for (const p of body.projects ?? []) {
        if (!p || typeof p.id !== "string" || typeof p.updatedAt !== "string") continue;
        if (idx[p.id] && idx[p.id] > p.updatedAt) continue; // 서버가 더 최신이면 덮어쓰지 않음
        cmds.push(["SET", P(p.id), JSON.stringify(p)], ["HSET", "lab:pidx", p.id, p.updatedAt], ["HDEL", "lab:del", p.id]);
        saved.push(p.id);
      }
      for (const [id, at] of Object.entries(body.deleted ?? {})) {
        if (idx[id] && idx[id] > at) continue; // 삭제 뒤에 다른 곳에서 고친 프로젝트는 살린다
        cmds.push(["DEL", P(id)], ["HDEL", "lab:pidx", id], ["HSET", "lab:del", id, at]);
      }
      if (body.worklog && Array.isArray(body.worklog.entries)) {
        const cur = await kv(["GET", "lab:worklog"]);
        const prev = typeof cur === "string" ? JSON.parse(cur) as { updatedAt?: string } : null;
        if (!prev?.updatedAt || prev.updatedAt <= body.worklog.updatedAt) cmds.push(["SET", "lab:worklog", JSON.stringify(body.worklog)]);
      }
      if (cmds.length) await kvPipeline(cmds);
      return NextResponse.json({ ok: true, saved });
    }
    return NextResponse.json({ error: "알 수 없는 요청" }, { status: 400 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "저장소 오류" }, { status: 502 });
  }
}
