// Works out which Blood variables are still needed at every call and at the start of every loop turn.
// The engine frees what it can't see in use, and it can't see Blood variables, so the program lists them.
import type { Arg, Cond, Stmt, Type } from "./ir.js";
import type { Machine } from "./machine.js";

type Names = ReadonlySet<string>;
interface Ctx { out: Names; again: Names; fail: Names; blocks: Names[] }
const none: Names = new Set();

/** Calls that may run translated code which frees memory. Every other operation keeps memory as it is. */
const calls = new Set(["call", "construct", "direct_eval"]);

export function markLive(body: Stmt[]): Map<string, Type> {
  const types = new Map<string, Type>();
  collect(body, types);
  sequence(body, none, { out: none, again: none, fail: none, blocks: [] });
  return types;
}

export function markMachine(m: Machine): Map<string, Type> {
  const types = new Map<string, Type>(m.vars.map((v) => [v.name, v.type]));
  m.blocks.forEach((b) => collect(b, types));
  const blocks: Names[] = m.blocks.map(() => none);
  const handler = new Map(m.handlers.flatMap((h) => h.blocks.map((b) => [b, h] as const)));
  for (let changed = true; changed;) {
    changed = false;
    for (let i = m.blocks.length - 1; i >= 0; i--) {
      const h = handler.get(i);
      const before = sequence(m.blocks[i], none, { out: none, again: none, fail: h ? without(blocks[h.next], h.result) : none, blocks });
      if (before.size !== blocks[i].size) { blocks[i] = before; changed = true; }
    }
  }
  return types;
}

function collect(list: Stmt[], types: Map<string, Type>): void {
  for (const s of list) switch (s.s) {
    case "op": if (s.dst && s.declare) types.set(s.dst, s.type); break;
    case "let": types.set(s.name, s.type); break;
    case "if": collect(s.then, types); collect(s.else, types); break;
    case "try": if (!s.result.startsWith("=")) types.set(s.result, "result"); collect(s.body, types); break;
    case "caught": types.set(s.name, "value"); collect(s.body, types); break;
    case "loop": collect(s.body, types); break;
  }
}

/** Marks a list of statements and returns what is needed before it. */
function sequence(list: Stmt[], after: Names, ctx: Ctx): Names {
  let live = after;
  for (let i = list.length - 1; i >= 0; i--) live = statement(list[i], live, ctx);
  return live;
}

function statement(s: Stmt, after: Names, ctx: Ctx): Names {
  switch (s.s) {
    case "op": {
      const rest = union(s.dst ? without(after, s.dst) : after, ctx.fail);
      if (calls.has(s.fn)) s.keep = [...rest];
      return union(rest, ...s.args.map(inArg));
    }
    case "turn": s.keep = [...after]; return after;
    case "let": return union(without(after, s.name), s.v ? inArg(s.v) : none);
    case "set": return union(without(after, s.name), inArg(s.v));
    case "if": return union(inCond(s.c), sequence(s.then, after, ctx), sequence(s.else, after, ctx));
    case "loop": {
      let head: Names = none;
      for (;;) {
        const next = sequence(s.body, head, { ...ctx, out: after, again: head });
        if (next.size === head.size) return head;
        head = next;
      }
    }
    case "break": return ctx.out;
    case "continue": return ctx.again;
    case "goto": return ctx.blocks[s.to];
    case "return": return inArg(s.v);
    case "throw": return union(ctx.fail, inArg(s.v));
    case "try": {
      const rest = without(after, s.result.replace("=", ""));
      return sequence(s.body, rest, { ...ctx, fail: rest });
    }
    case "caught": return union(after, new Set([s.result]), ctx.fail, without(sequence(s.body, after, ctx), s.name));
    case "rethrow": return union(after, new Set([s.result]), ctx.fail);
    case "ok": return without(after, s.result);
    case "suspend": {
      const next = without(ctx.blocks[s.state!], s.dst);
      s.keep = [...next];
      return union(next, inArg(s.v), new Set([s.env]));
    }
    case "note": return after;
  }
}

function words(s: string): Names { return new Set(s.match(/[A-Za-z_][\w.]*/g) ?? []); }
function inCond(c: Cond): Names { return c.c === "flag" ? words(c.name) : none; }
function inArg(a: Arg): Names {
  if (a.a === "local" || a.a === "flag") return words(a.name);
  if (a.a === "raw") return words(a.s);
  if (a.a === "list") return union(...a.items.map(inArg));
  return none;
}
function without(s: Names, name: string): Names {
  if (!s.has(name)) return s;
  const out = new Set(s);
  out.delete(name);
  return out;
}
function union(...all: Names[]): Names {
  const some = all.filter((s) => s.size);
  if (some.length < 2) return some[0] ?? none;
  const out = new Set(some[0]);
  for (const s of some.slice(1)) for (const x of s) out.add(x);
  return out;
}
