/**
 * 서버 저장소: Upstash Redis REST (Vercel Marketplace 'Upstash for Redis' 연결 시 환경변수 자동 등록).
 * 패키지 없이 REST로 호출한다. 키는 서버 환경변수에서만 읽는다.
 */
const URL_ENV = ["KV_REST_API_URL", "UPSTASH_REDIS_REST_URL"];
const TOKEN_ENV = ["KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_TOKEN"];

function env(names: string[]) {
  for (const n of names) { const v = process.env[n]; if (v) return v.replace(/\/+$/, ""); }
  return undefined;
}

export function kvConfigured() { return Boolean(env(URL_ENV) && env(TOKEN_ENV)); }

type Cmd = (string | number)[];

export async function kvPipeline(cmds: Cmd[]): Promise<unknown[]> {
  if (!cmds.length) return [];
  const url = env(URL_ENV), token = env(TOKEN_ENV);
  if (!url || !token) throw new Error("서버 저장소가 설정되지 않았습니다.");
  const res = await fetch(`${url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmds.map((c) => c.map(String))),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`저장소 오류 (${res.status})`);
  const data = (await res.json()) as Array<{ result?: unknown; error?: string }>;
  const err = data.find((d) => d.error);
  if (err) throw new Error(`저장소 오류: ${err.error}`);
  return data.map((d) => d.result);
}

export async function kv(cmd: Cmd) { return (await kvPipeline([cmd]))[0]; }

/** HGETALL 결과(평평한 배열 또는 객체)를 객체로 */
export function hashToObject(v: unknown): Record<string, string> {
  if (Array.isArray(v)) { const o: Record<string, string> = {}; for (let i = 0; i + 1 < v.length; i += 2) o[String(v[i])] = String(v[i + 1]); return o; }
  if (v && typeof v === "object") return v as Record<string, string>;
  return {};
}
