/**
 * 개요표 양식용 소형 수식 계산기.
 * 엑셀을 열기 전(미리보기·모바일·보호된 보기)에도 결과값이 보이도록 서버에서 산식 결과를 미리 계산해 캐시값으로 넣는다.
 * 지원: 숫자·문자열·셀/범위 참조($ 허용), + - * / ^ & %, 비교(= <> < > <= >=),
 *       IF·SUM·SUMPRODUCT·COUNTIF·MAX·MIN·ROUND·ROUNDUP·ROUNDDOWN·OR·AND·TEXT·ABS
 */
export type Scalar = number | string | boolean | null;
export type ErrorValue = { error: string };
type Val = Scalar | ErrorValue;
type RangeVal = { range: Val[] };
type Any = Val | RangeVal;

export interface FormulaSheet {
  /** 셀 주소 → 값 (수식은 "=..." 문자열) */
  get(addr: string): Scalar | undefined;
}

const isErr = (v: unknown): v is ErrorValue => typeof v === "object" && v !== null && "error" in v;
const isRange = (v: unknown): v is RangeVal => typeof v === "object" && v !== null && "range" in v;

export function colToNum(col: string): number {
  let n = 0;
  for (const ch of col) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
export function numToCol(n: number): string {
  let s = "";
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

type Tok = { t: "num"; v: number } | { t: "str"; v: string } | { t: "ref"; v: string } | { t: "fn"; v: string } | { t: "op"; v: string };

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === " ") { i++; continue; }
    if (c === '"') {
      let j = i + 1, s = "";
      while (j < src.length) {
        if (src[j] === '"') { if (src[j + 1] === '"') { s += '"'; j += 2; continue; } break; }
        s += src[j++];
      }
      out.push({ t: "str", v: s }); i = j + 1; continue;
    }
    const num = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) { out.push({ t: "num", v: Number(num[0]) }); i += num[0].length; continue; }
    const ref = /^\$?[A-Z]{1,3}\$?\d+(:\$?[A-Z]{1,3}\$?\d+)?/.exec(src.slice(i));
    if (ref && !/^[A-Z.]*\(/.test(src.slice(i))) { out.push({ t: "ref", v: ref[0].replace(/\$/g, "") }); i += ref[0].length; continue; }
    const fn = /^[A-Z][A-Z0-9.]*(?=\()/.exec(src.slice(i));
    if (fn) { out.push({ t: "fn", v: fn[0] }); i += fn[0].length; continue; }
    const two = src.slice(i, i + 2);
    if (two === "<>" || two === "<=" || two === ">=") { out.push({ t: "op", v: two }); i += 2; continue; }
    if ("+-*/^&=<>(),%".includes(c)) { out.push({ t: "op", v: c }); i++; continue; }
    if (src.slice(i, i + 4).toUpperCase() === "TRUE") { out.push({ t: "num", v: 1 }); i += 4; continue; }
    if (src.slice(i, i + 5).toUpperCase() === "FALSE") { out.push({ t: "num", v: 0 }); i += 5; continue; }
    throw new Error(`수식 해석 불가: ${src}`);
  }
  return out;
}

type Node =
  | { k: "lit"; v: Scalar }
  | { k: "ref"; a: string }
  | { k: "fn"; name: string; args: Node[] }
  | { k: "un"; op: string; x: Node }
  | { k: "bin"; op: string; l: Node; r: Node }
  | { k: "pct"; x: Node };

function parse(toks: Tok[]): Node {
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek()?.t === "op" && peek()!.v === v;
  const expect = (v: string) => { if (!isOp(v)) throw new Error(`'${v}' 필요`); p++; };
  const levels: string[][] = [["=", "<>", "<", ">", "<=", ">="], ["&"], ["+", "-"], ["*", "/"], ["^"]];
  const bin = (lvl: number): Node => {
    if (lvl === levels.length) return unary();
    let l = bin(lvl + 1);
    while (peek()?.t === "op" && levels[lvl].includes(String(peek()!.v))) { const op = String(toks[p++].v); l = { k: "bin", op, l, r: bin(lvl + 1) }; }
    return l;
  };
  const unary = (): Node => {
    if (isOp("-")) { p++; return { k: "un", op: "-", x: unary() }; }
    if (isOp("+")) { p++; return unary(); }
    let x = primary();
    while (isOp("%")) { p++; x = { k: "pct", x }; }
    return x;
  };
  const primary = (): Node => {
    const t = toks[p++];
    if (!t) throw new Error("수식 끝");
    if (t.t === "num") return { k: "lit", v: t.v };
    if (t.t === "str") return { k: "lit", v: t.v };
    if (t.t === "ref") return { k: "ref", a: t.v };
    if (t.t === "fn") {
      expect("(");
      const args: Node[] = [];
      if (!isOp(")")) { args.push(bin(0)); while (isOp(",")) { p++; args.push(bin(0)); } }
      expect(")");
      return { k: "fn", name: t.v.replace(/^_xlfn\./, ""), args };
    }
    if (t.v === "(") { const e = bin(0); expect(")"); return e; }
    throw new Error(`예상치 못한 '${t.v}'`);
  };
  const n = bin(0);
  if (p !== toks.length) throw new Error("수식 끝 이후 토큰");
  return n;
}

const toNum = (v: Val): number | ErrorValue => {
  if (isErr(v)) return v;
  if (v === null || v === "") return 0;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return v;
  const n = Number(v);
  return Number.isFinite(n) && v.trim() !== "" ? n : { error: "#VALUE!" };
};
const toStr = (v: Val): string => {
  if (v === null) return "";
  if (typeof v === "boolean") return v ? "TRUE" : "FALSE";
  if (typeof v === "number") return fmtGeneral(v);
  return String(v);
};
function fmtGeneral(n: number): string {
  if (Number.isInteger(n)) return String(n);
  return String(Number(n.toPrecision(15)));
}
const toBool = (v: Val): boolean | ErrorValue => {
  if (isErr(v)) return v;
  if (typeof v === "boolean") return v;
  if (v === null || v === "") return false;
  if (typeof v === "number") return v !== 0;
  const u = v.toUpperCase();
  if (u === "TRUE") return true;
  if (u === "FALSE") return false;
  return { error: "#VALUE!" };
};

function compare(a: Val, b: Val): number {
  // 엑셀: 빈 셀은 비교 상대 타입의 빈 값으로 취급
  const ea = a === null ? (typeof b === "string" ? "" : typeof b === "boolean" ? false : 0) : a;
  const eb = b === null ? (typeof a === "string" ? "" : typeof a === "boolean" ? false : 0) : b;
  const rank = (v: Scalar) => (typeof v === "number" ? 0 : typeof v === "string" ? 1 : 2);
  const ra = rank(ea as Scalar), rb = rank(eb as Scalar);
  if (ra !== rb) return ra - rb;
  if (typeof ea === "string") { const x = ea.toLowerCase(), y = (eb as string).toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }
  const x = Number(ea), y = Number(eb);
  return Math.abs(x - y) < 1e-12 * Math.max(1, Math.abs(x), Math.abs(y)) ? 0 : x < y ? -1 : 1;
}

function textFormat(n: number, fmt: string): string {
  const pct = fmt.endsWith("%");
  const core = pct ? fmt.slice(0, -1) : fmt;
  const dec = core.includes(".") ? core.split(".")[1].length : 0;
  const comma = core.includes(",");
  const v = pct ? n * 100 : n;
  let s = roundHalfUp(v, dec).toFixed(dec);
  if (comma) { const [i, d] = s.split("."); s = i.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (d ? "." + d : ""); }
  return s + (pct ? "%" : "");
}
function roundHalfUp(n: number, d: number): number {
  const f = 10 ** d;
  const x = Math.abs(n) * f;
  const r = Math.round(Number(x.toPrecision(15)));
  return (Math.sign(n) * r) / f;
}
function roundDir(n: number, d: number, up: boolean): number {
  const f = 10 ** d;
  const x = Number((Math.abs(n) * f).toPrecision(15));
  return (Math.sign(n) * (up ? Math.ceil(x) : Math.floor(x))) / f;
}

export class FormulaEvaluator {
  private cache = new Map<string, Val>();
  private stack = new Set<string>();
  private parsed = new Map<string, Node>();
  private sheet: FormulaSheet;
  constructor(sheet: FormulaSheet) { this.sheet = sheet; }

  value(addr: string): Val {
    if (this.cache.has(addr)) return this.cache.get(addr)!;
    const raw = this.sheet.get(addr);
    if (typeof raw === "string" && raw.startsWith("=")) {
      if (this.stack.has(addr)) return { error: "#CIRC!" };
      this.stack.add(addr);
      let v: Val;
      try {
        let node = this.parsed.get(addr);
        if (!node) { node = parse(tokenize(raw.slice(1))); this.parsed.set(addr, node); }
        const r = this.ev(node);
        v = isRange(r) ? (r.range[0] ?? null) : r;
        if (v === null) v = 0;
      } catch {
        v = { error: "#NAME?" };
      }
      this.stack.delete(addr);
      this.cache.set(addr, v);
      return v;
    }
    const v = raw === undefined ? null : raw;
    this.cache.set(addr, v);
    return v;
  }

  private rangeVals(a: string): Val[] {
    const [s, e] = a.split(":");
    const ms = /^([A-Z]+)(\d+)$/.exec(s)!, me = /^([A-Z]+)(\d+)$/.exec(e)!;
    const c1 = colToNum(ms[1]), c2 = colToNum(me[1]), r1 = Number(ms[2]), r2 = Number(me[2]);
    const out: Val[] = [];
    for (let r = Math.min(r1, r2); r <= Math.max(r1, r2); r++)
      for (let c = Math.min(c1, c2); c <= Math.max(c1, c2); c++) out.push(this.value(numToCol(c) + r));
    return out;
  }

  private ev(n: Node): Any {
    switch (n.k) {
      case "lit": return n.v;
      case "ref": return n.a.includes(":") ? { range: this.rangeVals(n.a) } : this.value(n.a);
      case "pct": { const x = toNum(this.sc(n.x)); return isErr(x) ? x : x / 100; }
      case "un": { const x = toNum(this.sc(n.x)); return isErr(x) ? x : -x; }
      case "bin": {
        const l = this.sc(n.l), r = this.sc(n.r);
        if (isErr(l)) return l;
        if (isErr(r)) return r;
        if (n.op === "&") return toStr(l) + toStr(r);
        if (["=", "<>", "<", ">", "<=", ">="].includes(n.op)) {
          const c = compare(l, r);
          return n.op === "=" ? c === 0 : n.op === "<>" ? c !== 0 : n.op === "<" ? c < 0 : n.op === ">" ? c > 0 : n.op === "<=" ? c <= 0 : c >= 0;
        }
        const a = toNum(l), b = toNum(r);
        if (isErr(a)) return a;
        if (isErr(b)) return b;
        switch (n.op) {
          case "+": return a + b;
          case "-": return a - b;
          case "*": return a * b;
          case "/": return b === 0 ? { error: "#DIV/0!" } : a / b;
          case "^": return a ** b;
        }
        return { error: "#VALUE!" };
      }
      case "fn": return this.fn(n.name.toUpperCase(), n.args);
    }
  }
  private sc(n: Node): Val {
    const v = this.ev(n);
    return isRange(v) ? (v.range[0] ?? null) : v;
  }
  /** SUM·MAX 등: 범위 안의 문자열·빈칸은 무시, 직접 인수는 숫자로 변환 */
  private nums(args: Node[]): number[] | ErrorValue {
    const out: number[] = [];
    for (const a of args) {
      const v = this.ev(a);
      if (isRange(v)) {
        for (const x of v.range) { if (isErr(x)) return x; if (typeof x === "number") out.push(x); }
      } else {
        const x = toNum(v);
        if (isErr(x)) return x;
        out.push(x);
      }
    }
    return out;
  }
  private fn(name: string, args: Node[]): Any {
    switch (name) {
      case "IF": {
        const c = toBool(this.sc(args[0]));
        if (isErr(c)) return c;
        if (c) return args[1] ? this.sc(args[1]) : true;
        return args[2] ? this.sc(args[2]) : false;
      }
      case "SUM": { const x = this.nums(args); return isErr(x) ? x : x.reduce((s, v) => s + v, 0); }
      case "MAX": { const x = this.nums(args); return isErr(x) ? x : x.length ? Math.max(...x) : 0; }
      case "MIN": { const x = this.nums(args); return isErr(x) ? x : x.length ? Math.min(...x) : 0; }
      case "ABS": { const x = toNum(this.sc(args[0])); return isErr(x) ? x : Math.abs(x); }
      case "ROUND": case "ROUNDUP": case "ROUNDDOWN": {
        const x = toNum(this.sc(args[0])), d = toNum(args[1] ? this.sc(args[1]) : 0);
        if (isErr(x)) return x;
        if (isErr(d)) return d;
        return name === "ROUND" ? roundHalfUp(x, d) : roundDir(x, d, name === "ROUNDUP");
      }
      case "OR": case "AND": {
        const bs: boolean[] = [];
        for (const a of args) {
          const v = this.ev(a);
          const list = isRange(v) ? v.range.filter((x) => typeof x === "boolean" || typeof x === "number") : [v];
          for (const x of list) { const b = toBool(x); if (isErr(b)) return b; bs.push(b); }
        }
        return name === "OR" ? bs.some(Boolean) : bs.every(Boolean);
      }
      case "SUMPRODUCT": {
        const arrs = args.map((a) => { const v = this.ev(a); return isRange(v) ? v.range : [v]; });
        let s = 0;
        for (let i = 0; i < arrs[0].length; i++) {
          let p = 1;
          for (const arr of arrs) { const x = arr[i]; if (isErr(x)) return x; p *= typeof x === "number" ? x : 0; }
          s += p;
        }
        return s;
      }
      case "COUNTIF": {
        const v = this.ev(args[0]);
        const list = isRange(v) ? v.range : [v];
        const crit = toStr(this.sc(args[1]));
        const m = /^(<=|>=|<>|<|>|=)?(.*)$/.exec(crit)!;
        const op = m[1] ?? "=";
        const target: Val = m[2] !== "" && Number.isFinite(Number(m[2])) ? Number(m[2]) : m[2];
        let c = 0;
        for (const x of list) {
          if (isErr(x)) continue;
          if (typeof target === "number" && typeof x !== "number") { if (op === "<>") c++; continue; }
          if (x === null && target !== "") { if (op === "<>") c++; continue; }
          const r = compare(x, target);
          if ((op === "=" && r === 0) || (op === "<>" && r !== 0) || (op === "<" && r < 0) || (op === ">" && r > 0) || (op === "<=" && r <= 0) || (op === ">=" && r >= 0)) c++;
        }
        return c;
      }
      case "TEXT": {
        const x = toNum(this.sc(args[0]));
        if (isErr(x)) return x;
        return textFormat(x, toStr(this.sc(args[1])));
      }
    }
    return { error: "#NAME?" };
  }
}
