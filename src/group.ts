// Blood allows about 500 `let`s in a row in one function. Long lists of statements are split here:
// temporaries go into blocks of their own, and only variables used across blocks stay outside.
import type { Arg, Cond, Stmt, Type } from "./ir.js";

/** Lists with fewer declarations than this stay as they are. */
const SHORT = 60;
/** A variable used this many statements after its declaration stays outside the blocks. */
const FAR = 30;
/** Declarations put together in one block. */
const FULL = 25;

export function group(list: Stmt[]): Stmt[] {
  const inner = list.map((s): Stmt =>
    s.s === "if" ? { ...s, then: group(s.then), else: group(s.else) }
    : s.s === "loop" || s.s === "try" || s.s === "caught" ? { ...s, body: group(s.body) }
    : s);
  const declared = new Map<string, { at: number; last: number; type: Type }>();
  inner.forEach((s, i) => {
    mentions([s], (name) => { const d = declared.get(name); if (d) d.last = i; });
    const d = declares(s);
    if (d) declared.set(d.name, { at: i, last: i, type: d.type });
  });
  if (declared.size < SHORT) return inner;

  const outside = new Set([...declared].filter(([, d]) => d.last - d.at > FAR).map(([name]) => name));
  const out: Stmt[] = [];
  for (const name of outside) out.push({ s: "let", name, type: declared.get(name)!.type, v: start(declared.get(name)!.type) });
  for (let i = 0; i < inner.length;) {
    let end = i, count = 0;
    for (let j = i; j < inner.length && (j <= end || count < FULL); j++) {
      end = Math.max(end, j);
      const d = declares(inner[j]);
      if (d && !outside.has(d.name)) { count++; end = Math.max(end, declared.get(d.name)!.last); }
    }
    const part = inner.slice(i, end + 1).map((s) => assign(s, outside));
    // What ends a list has to stay the last statement of that list.
    const ending = part.length && ["return", "throw", "break", "continue", "goto", "suspend"].includes(part[part.length - 1].s);
    if (count && !ending) out.push({ s: "if", c: { c: "const", v: true }, then: part, else: [], part: true });
    else out.push(...part);
    i = end + 1;
  }
  return out;
}

/** What a part needs from outside when it becomes a function of its own, or null when it has to stay. */
export function outline(part: Stmt[], types: Map<string, Type>): { reads: string[]; writes: string[]; returns: boolean } | null {
  const inside = new Set<string>(), used = new Set<string>(), writes = new Set<string>();
  let returns = false, stays = false;
  const visit = (list: Stmt[], inLoop: boolean): void => {
    for (const s of list) {
      const d = declares(s);
      if (d) inside.add(d.name);
      switch (s.s) {
        case "op":
          if (s.dst && !s.declare) writes.add(s.dst);
          for (const a of s.args) if (a.a === "raw" && a.s.startsWith("mut ")) writes.add(a.s.slice(4));
          s.keep?.forEach((n) => used.add(n));
          break;
        case "turn": s.keep?.forEach((n) => used.add(n)); break;
        case "set": writes.add(s.name); break;
        case "ok": writes.add(s.result); break;
        case "if": visit(s.then, inLoop); visit(s.else, inLoop); break;
        case "loop": visit(s.body, true); break;
        case "try": if (s.result.startsWith("=")) writes.add(s.result.slice(1)); visit(s.body, inLoop); break;
        case "caught": inside.add(s.name); visit(s.body, inLoop); break;
        case "break": case "continue": if (!inLoop) stays = true; break;
        case "goto": case "suspend": stays = true; break;
        case "return": returns = true; break;
      }
    }
  };
  visit(part, false);
  if (stays) return null;
  mentions(part, (n) => used.add(n));
  const outer = [...used].filter((n) => !inside.has(n) && (types.has(n) || n === "mode"));
  return { reads: outer.filter((n) => !writes.has(n)), writes: outer.filter((n) => writes.has(n)), returns };
}

/** How many statements there are, counting the ones inside others. */
export function size(list: Stmt[]): number {
  return list.reduce((n, s) => n + 1 + (s.s === "if" ? size(s.then) + size(s.else) : s.s === "loop" || s.s === "try" || s.s === "caught" ? size(s.body) : 0), 0);
}

function start(type: Type): Arg {
  switch (type) {
    case "value": return { a: "undefined" };
    case "bool": return { a: "raw", s: "false" };
    case "scope": return { a: "raw", s: "env" };
    case "u32": return { a: "int", v: 0 };
    case "result": return { a: "raw", s: ".Ok(())" };
    default: return { a: "raw", s: "[]" };
  }
}

function declares(s: Stmt): { name: string; type: Type } | null {
  if (s.s === "op" && s.dst && s.declare) return { name: s.dst, type: s.type };
  if (s.s === "let") return { name: s.name, type: s.type };
  if (s.s === "try" && !s.result.startsWith("=")) return { name: s.result, type: "result" };
  return null;
}

/** Turns the declaration of a variable that is declared outside into an assignment. */
function assign(s: Stmt, outside: Set<string>): Stmt {
  const d = declares(s);
  if (!d || !outside.has(d.name)) return s;
  if (s.s === "op") return { ...s, declare: false };
  if (s.s === "let") return { s: "set", name: s.name, v: s.v ?? { a: "raw", s: "[]" } };
  return s.s === "try" ? { ...s, result: "=" + s.result } : s;
}

/** Calls `use` with every Blood name the statements mention. */
export function mentions(list: Stmt[], use: (name: string) => void): void {
  const words = (s: string): void => { for (const w of s.match(/[A-Za-z_]\w*/g) ?? []) use(w); };
  const cond = (c: Cond): void => { if (c.c === "flag") words(c.name); };
  const arg = (a: Arg): void => {
    if (a.a === "local" || a.a === "flag") words(a.name);
    else if (a.a === "raw") words(a.s);
    else if (a.a === "list") a.items.forEach(arg);
  };
  for (const s of list) switch (s.s) {
    case "op": s.args.forEach(arg); if (s.dst) use(s.dst); break;
    case "let": if (s.v) arg(s.v); use(s.name); break;
    case "set": use(s.name); arg(s.v); break;
    case "if": cond(s.c); mentions(s.then, use); mentions(s.else, use); break;
    case "loop": mentions(s.body, use); break;
    case "return": case "throw": arg(s.v); break;
    case "try": words(s.result); mentions(s.body, use); break;
    case "caught": use(s.result); use(s.name); mentions(s.body, use); break;
    case "rethrow": case "ok": use(s.result); break;
    case "suspend": arg(s.v); use(s.env); use(s.dst); break;
  }
}
