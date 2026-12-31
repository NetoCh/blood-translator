// Turns a function that can stop and go on (a generator or async function) into numbered blocks.
// Blood functions can't stop halfway, so each part between two stops becomes a block, and the
// variables that several blocks use are kept with the generator while it waits.
import type { Arg, Atom, Cond, Stmt, Type } from "./ir.js";
import { ends } from "./ir.js";

export interface Machine {
  vars: { name: string; type: Type }[];
  blocks: Stmt[][];
  handlers: Handler[];
}
/** A `try` that contains stops: a failure in its blocks is kept in `result`, and block `next` runs. */
export interface Handler { blocks: number[]; result: string; next: number }

interface Target { out: number; again: number }

export function toMachine(body: Stmt[]): Machine {
  const blocks: Stmt[][] = [], handlers: Handler[] = [];
  let region: Handler | null = null;
  let cur: Stmt[] = [];
  const make = (r: Handler | null = region): number => { blocks.push([]); r?.blocks.push(blocks.length - 1); return blocks.length - 1; };
  const go = (to: number): void => { if (!ends(cur)) cur.push({ s: "goto", to }); };
  const at = (n: number): void => { cur = blocks[n]; };

  function flatten(list: Stmt[], target: Target | null): void {
    for (const s of list) {
      if (ends(cur)) return;
      if (!stops([s])) { cur.push(redirect(s, target)); continue; }
      switch (s.s) {
        case "suspend": {
          const next = make();
          cur.push({ ...s, state: next });
          at(next);
          break;
        }
        case "if": {
          const join = make();
          const side = (part: Stmt[]): Stmt[] => {
            if (!stops(part)) { const inline = part.map((x) => redirect(x, target)); return ends(inline) ? inline : [...inline, { s: "goto", to: join }]; }
            const here = cur, start = make();
            at(start);
            flatten(part, target);
            go(join);
            cur = here;
            return [{ s: "goto", to: start }];
          };
          cur.push({ s: "if", c: s.c, then: side(s.then), else: side(s.else) });
          at(join);
          break;
        }
        case "loop": {
          const head = make(), out = make();
          go(head);
          at(head);
          flatten(s.body, { out, again: head });
          go(head);
          at(out);
          break;
        }
        case "try": {
          const next = make(), outer: Handler | null = region;
          const mine: Handler = { blocks: [], result: s.result.replace("=", ""), next };
          handlers.push(mine);
          const start = make(mine);
          go(start);
          region = mine;
          at(start);
          flatten(s.body, target);
          if (!ends(cur)) cur.push({ s: "ok", result: mine.result });
          go(next);
          region = outer;
          at(next);
          break;
        }
        case "caught": {
          const start = make(), join = make();
          cur.push({ s: "caught", result: s.result, name: `${s.name}_now`, body: [{ s: "let", name: s.name, type: "value", v: { a: "local", name: `${s.name}_now` } }, { s: "goto", to: start }] });
          go(join);
          at(start);
          flatten(s.body, target);
          go(join);
          at(join);
          break;
        }
      }
    }
  }
  at(make());
  flatten(body, null);
  return keepShared({ vars: [], blocks, handlers });
}

function stops(list: Stmt[]): boolean {
  return list.some((s) => s.s === "suspend" || (s.s === "if" && (stops(s.then) || stops(s.else))) || ((s.s === "loop" || s.s === "try" || s.s === "caught") && stops(s.body)));
}

/** `break` and `continue` of a loop that became blocks turn into jumps between blocks. */
function redirect(s: Stmt, target: Target | null): Stmt {
  if (!target) return s;
  const all = (list: Stmt[]): Stmt[] => list.map((x) => redirect(x, target));
  switch (s.s) {
    case "break": return { s: "goto", to: target.out };
    case "continue": return { s: "goto", to: target.again };
    case "if": return { ...s, then: all(s.then), else: all(s.else) };
    case "try": case "caught": return { ...s, body: all(s.body) };
    default: return s;
  }
}

/** Finds the variables that more than one block mentions and moves their declarations out of the blocks. */
function keepShared(m: Machine): Machine {
  const types = new Map<string, Type>(), seen = new Map<string, Set<number>>();
  const always = new Set<string>();
  m.blocks.forEach((b, i) => walk(b, (name) => { let s = seen.get(name); if (!s) seen.set(name, s = new Set()); s.add(i); }, (name, type) => types.set(name, type), (name) => always.add(name)));
  for (const h of m.handlers) { types.set(h.result, "result"); always.add(h.result); }
  const shared = new Set([...types.keys()].filter((n) => always.has(n) || (seen.get(n)?.size ?? 0) > 1));
  m.vars = [...shared].map((name) => ({ name, type: types.get(name)! }));
  const move = (list: Stmt[]): Stmt[] => list.map((s): Stmt => {
    switch (s.s) {
      case "op": return s.dst && s.declare && shared.has(s.dst) ? { ...s, declare: false } : s;
      case "let": return shared.has(s.name) ? { s: "set", name: s.name, v: s.v ?? { a: "raw", s: "[]" } } : s;
      case "if": return { ...s, then: move(s.then), else: move(s.else) };
      case "loop": case "caught": return { ...s, body: move(s.body) };
      case "try": return { ...s, body: move(s.body), result: shared.has(s.result) ? "=" + s.result : s.result };
      default: return s;
    }
  });
  m.blocks = m.blocks.map(move);
  return m;
}

function walk(list: Stmt[], use: (name: string) => void, declare: (name: string, type: Type) => void, always: (name: string) => void): void {
  const words = (s: string): void => { for (const w of s.match(/[A-Za-z_]\w*/g) ?? []) use(w); };
  const cond = (c: Cond): void => { if (c.c === "flag") words(c.name); };
  const arg = (a: Arg): void => {
    if (a.a === "local" || a.a === "flag") words(a.name);
    else if (a.a === "raw") words(a.s);
    else if (a.a === "list") a.items.forEach((x: Atom) => arg(x));
  };
  for (const s of list) switch (s.s) {
    case "op": s.args.forEach(arg); if (s.dst) { use(s.dst); if (s.declare) declare(s.dst, s.type); } break;
    case "let": if (s.v) arg(s.v); use(s.name); declare(s.name, s.type); break;
    case "set": use(s.name); arg(s.v); break;
    case "if": cond(s.c); walk(s.then, use, declare, always); walk(s.else, use, declare, always); break;
    case "loop": walk(s.body, use, declare, always); break;
    case "return": case "throw": arg(s.v); break;
    case "try": use(s.result.replace("=", "")); if (!s.result.startsWith("=")) declare(s.result, "result"); walk(s.body, use, declare, always); break;
    case "caught": use(s.result); use(s.name); walk(s.body, use, declare, always); break;
    case "rethrow": case "ok": use(s.result); break;
    case "suspend": arg(s.v); use(s.env); if (s.dst) { use(s.dst); declare(s.dst, "value"); always(s.dst); } break;
  }
}
