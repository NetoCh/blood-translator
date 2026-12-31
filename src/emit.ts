// The only file that writes Blood text.
import type { Arg, Atom, Cond, Fn, Kind, Stmt, Type } from "./ir.js";
import { toMachine, type Machine } from "./machine.js";
import { flavorName } from "./lower.js";
import { markLive, markMachine } from "./live.js";
import { group, outline, size } from "./group.js";

const V = "web_js.Value";
const FAILS = "needs { web_js.HostBridge } fails { web_js.ExecError }";

/** How each runtime function takes the engine (`mut vm`, `vm`, or not at all) and whether it can throw. */
const signatures: Record<string, ["mut" | "read" | "none", boolean]> = {};
const describe = (vm: "mut" | "read" | "none", throws: boolean, names: string): void => { for (const n of names.split(" ")) signatures[n] = [vm, throws]; };
describe("mut", true, "less at_most greater at_least loosely_equal has instance_of add sub mul div rem pow bit_and bit_or bit_xor shl shr ushr "
  + "negate to_number bit_not to_numeric to_text to_key get get_at set set_at get_private set_private has_private delete call construct "
  + "super_get super_set element_key load_checked store_checked check_ready global set_global throw_type_error throw_reference_error "
  + "iterate step close_iterator take take_rest skip keys_of next_key spread_args spread_object object_rest require_object define define_at "
  + "define_member define_member_at regexp join "
  + "class class_statics super_constructor super_construct check_first_super init_fields private_add "
  + "iterate_async async_next async_step async_close check_closed delegate delegate_done load_from require import_module direct_eval");
describe("mut", false, "derived_result text bigint increment decrement type_of type_of_global object array function scope declare declare_const store next_turn set_literal_proto "
  + "template_object rest_args arguments class_prototype class_fields private_name private_member resumable module_scope module_exports names_of import_meta");
describe("read", false, "truthy equal load current module_env peek_from");
describe("none", false, "is_undefined is_nullish is_present arg push_arg");

export function signature(name: string): ["mut" | "read" | "none", boolean] {
  const s = signatures[name];
  if (!s) throw new Error(`ts2blood bug: runtime function ${name} is not described`);
  return s;
}

export function quote(s: string): string {
  let out = '"';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === '"' || ch === "\\") out += "\\" + ch;
    else if (ch === "$") out += "$$";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (c < 32 || c === 127) out += `\\u{${c.toString(16)}}`;
    else out += ch;
  }
  return out + '"';
}

const loneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function number(v: number): string {
  if (Number.isInteger(v) && Math.abs(v) < 1e15 && !Object.is(v, -0)) return `${v}.0`;
  const plain = String(v);
  if (/^-?\d+\.\d+$/.test(plain)) return plain;
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, v);
  return `std.f64.from_bits(${bits.getBigUint64(0)}u64)`;
}

function atom(a: Atom): string {
  switch (a.a) {
    case "local": return a.name;
    case "num": return `.Number(${number(a.v)})`;
    case "bool": return `.Bool(${a.v})`;
    case "undefined": return ".Undefined";
    case "null": return ".Null";
    case "hole": return ".Uninitialized";
    case "flag": return `.Bool(${a.name})`;
  }
}

function arg(a: Arg): string {
  switch (a.a) {
    case "text": return quote(a.s);
    case "raw": return a.s;
    case "int": return String(a.v);
    case "list": return `[${a.items.map(atom).join(", ")}]`;
    case "texts": return `[${a.items.map(quote).join(", ")}]`;
    default: return atom(a);
  }
}

function cond(c: Cond): string {
  if (c.c === "const") return String(c.v);
  return c.not ? (/ /.test(c.name) ? `!(${c.name})` : `!${c.name}`) : c.name;
}

function call(fn: string, args: Arg[]): string {
  const only = args[0];
  if (fn === "text" && only.a === "text" && loneSurrogate.test(only.s))
    return `js.text_units(mut vm, [${[...Array(only.s.length).keys()].map((i) => only.s.charCodeAt(i)).join(", ")}])`;
  const [vm, throws] = signature(fn);
  const all = [...(vm === "mut" ? ["mut vm"] : vm === "read" ? ["vm"] : []), ...args.map(arg)];
  return `js.${fn}(${all.join(", ")})${throws ? "?" : ""}`;
}

const types = { value: V, bool: "bool", scope: "web_js.EnvId", list: `Vec<${V}>`, none: "()", u32: "u32", result: "Result<(), web_js.ExecError>" } as const;
const starts: Record<Type, string> = { value: ".Undefined", bool: "false", scope: "env", list: "[]", none: "()", u32: "0", result: ".Ok(())" };
const loaders: Record<Type, string> = { value: "slot", bool: "slot_flag", scope: "slot_scope", list: "slot_list", none: "slot", u32: "slot_count", result: "slot_result" };

class Printer {
  lines: string[] = [];
  private kept: Machine["vars"] = [];
  private types = new Map<string, Type>();
  private hold(names: string[]): void {
    this.line("js.mark(mut vm, base)");
    for (const n of names) {
      const t = this.types.get(n);
      if (t === "value") this.line(`js.hold(mut vm, ${n})`);
      else if (t === "scope" || t === "list" || t === "result") this.line(`js.hold_${t}(mut vm, ${n})`);
    }
  }
  /** Prints a whole function body, listing what it still needs wherever memory may be freed. */
  whole(f: Fn): void {
    const body = group(f.body);
    this.types = markLive(body);
    this.line("let base = js.base(vm)");
    this.body(body);
  }
  /** Functions made from the parts of a long one, printed after it. Blood needs much longer for one long function than for many short ones. */
  private parts: (() => void)[] = [];
  private splits = "";
  private made = 0;
  private part(list: Stmt[]): boolean {
    const o = this.splits ? outline(list, this.types) : null;
    if (!o) return false;
    const name = `${this.splits}_part${++this.made}`;
    const type = (n: string): string => n === "mode" ? "js.Mode" : types[this.types.get(n)!];
    const text = `${name}(${["mut vm", "env", "call", "args", "base", ...o.reads, ...o.writes.map((n) => `mut ${n}`)].join(", ")})?`;
    if (o.returns) { this.line(`if ${text} is .Some(result) { return result }`); } else this.line(text);
    this.parts.push(() => {
      this.line("");
      const all = [...o.reads.map((n) => `${n}: ${type(n)}`), ...o.writes.map((n) => `mut ${n}: ${type(n)}`)];
      this.line(`priv fn ${name}(${PARAMS}, base: js.Base${all.map((a) => ", " + a).join("")}) -> ${o.returns ? `Option<${V}>` : "()"} ${FAILS} {`);
      this.nest(() => {
        this.line("js.may_fail()?");
        this.optional = o.returns;
        this.body(list);
        this.optional = false;
        if (o.returns) this.line(".None");
      });
      this.line("}");
    });
    return true;
  }
  private optional = false;
  /** Prints the function `f` prints, then the parts that were split off. `body` tells whether it is long. */
  splitting(name: string, body: Stmt[], f: () => void): void {
    this.splits = size(body) > 250 ? name : "";
    this.made = 0;
    f();
    while (this.parts.length) this.parts.shift()!();
    this.splits = "";
  }
  private depth = 0;
  line(s: string): void { this.lines.push("    ".repeat(this.depth) + s); }
  nest(f: () => void): void { this.depth++; f(); this.depth--; }

  machine(m: Machine): void {
    this.kept = m.vars;
    this.types = markMachine(m);
    this.line("let base = js.base(vm)");
    const received = new Map<number, string>();
    for (const b of m.blocks) for (const s of allStops(b)) received.set(s.state!, s.dst);
    this.line("while true {");
    this.nest(() => {
      this.line("let outcome: Result<(), web_js.ExecError> = try {");
      this.nest(() => {
        this.line("while true {");
        this.nest(() => {
          this.line("match state {");
          this.nest(() => {
            m.blocks.forEach((b, i) => {
              this.line(`${i} => {`);
              this.nest(() => {
                const dst = received.get(i);
                if (dst) this.line(`${dst} = sent`);
                this.body(b);
                const last = b[b.length - 1];
                if (!last || !["goto", "return", "throw", "suspend"].includes(last.s)) this.line("return .Undefined");
              });
              this.line("}");
            });
            this.line("_ => { js.may_fail()?; return .Undefined }");
          });
          this.line("}");
        });
        this.line("}");
      });
      this.line("}");
      this.line("let failure = js.failed(outcome)?");
      this.line("match state {");
      this.nest(() => {
        for (const h of m.handlers) if (h.blocks.length) {
          this.line(`${h.blocks.join(" | ")} => {`);
          this.nest(() => { this.line(`${h.result} = .Err(.JsThrow(failure))`); this.line(`state = ${h.next}`); });
          this.line("}");
        }
        this.line("_ => fail web_js.ExecError.JsThrow(failure)");
      });
      this.line("}");
    });
    this.line("}");
    this.line(".Undefined");
    this.kept = [];
  }

  body(list: Stmt[]): void {
    for (let i = 0; i < list.length; i++) {
      const s = list[i], next = list[i + 1];
      // `let t = f(); return t` reads better as `return f()`.
      if (s.s === "op" && s.declare && s.type === "value" && !s.keep && next?.s === "return" && next.v.a === "local" && next.v.name === s.dst && !this.optional) {
        this.line(`return ${call(s.fn, s.args)}`);
        i++;
        continue;
      }
      this.stmt(s);
    }
  }

  stmt(s: Stmt): void {
    switch (s.s) {
      case "op": {
        if (s.keep) this.hold(s.keep);
        const text = call(s.fn, s.args);
        if (s.dst === null) this.line(text);
        else this.line(s.declare ? `let ${s.dst} = ${text}` : `${s.dst} = ${text}`);
        return;
      }
      case "let": this.line(`let ${s.name}: ${types[s.type]} = ${s.v ? arg(s.v) : "[]"}`); return;
      case "set": this.line(`${s.name} = ${arg(s.v)}`); return;
      case "if": {
        if (!s.then.length && !s.else.length) return;
        if (s.part && this.part(s.then)) return;
        const [c, then, other] = s.then.length ? [s.c, s.then, s.else] : [flip(s.c), s.else, []];
        this.line(`if ${cond(c)} {`);
        this.nest(() => this.body(then));
        if (other.length) { this.line("} else {"); this.nest(() => this.body(other)); }
        this.line("}");
        return;
      }
      case "loop": this.line("while true {"); this.nest(() => this.body(s.body)); this.line("}"); return;
      case "break": this.line("break"); return;
      case "continue": this.line("continue"); return;
      case "return": this.line(this.optional ? `return .Some(${atom(s.v)})` : `return ${atom(s.v)}`); return;
      case "throw": this.line(`fail web_js.ExecError.JsThrow(${atom(s.v)})`); return;
      case "try":
        this.line(s.result.startsWith("=") ? `${s.result.slice(1)} = try {` : `let ${s.result}: Result<(), web_js.ExecError> = try {`);
        // Blood refuses a `try` around code that can't fail, which JavaScript programs may contain.
        this.nest(() => { this.line("js.may_fail()?"); this.body(s.body); });
        this.line("}");
        return;
      case "caught":
        this.line(`if js.thrown(${s.result})? is .Some(${s.name}) {`);
        this.nest(() => this.body(s.body));
        this.line("}");
        return;
      case "rethrow": this.line(`js.rethrow(${s.result})?`); return;
      case "goto": this.line(`state = ${s.to}`); this.line("continue"); return;
      case "turn":
        this.line("if js.due(vm) {");
        this.nest(() => { this.hold(s.keep ?? []); this.line("js.collect(mut vm)"); });
        this.line("}");
        return;
      case "ok": this.line(`${s.result} = .Ok(())`); return;
      case "suspend": {
        const needed = new Set(s.keep);
        const kept = this.kept.map((v, i) => {
          if (!needed.has(v.name)) return ".Undefined";
          if (v.type === "bool") return `.Bool(${v.name})`;
          if (v.type === "u32") return `.Number(${v.name}.to_f64())`;
          if (v.type === "scope") return `.Number(${v.name}.raw.to_f64())`;
          if (v.type === "value") return v.name;
          this.line(`let kept_${i} = js.${v.type}_value(mut vm, ${v.name})`);
          return `kept_${i}`;
        });
        this.line(`js.stop(mut vm, g, ${s.state}, ${s.env}, .${s.how[0].toUpperCase()}${s.how.slice(1)}, [${kept.join(", ")}])`);
        this.line(`return ${atom(s.v)}`);
        return;
      }
      case "note": this.line(`// ${s.text}`); return;
    }
  }
}
const PARAMS = `mut vm: web_js.Vm, env: web_js.EnvId, call: js.Call, args: Vec<${V}>`;

/** A function that can stop. Its first call makes the generator; later ones go on with block `state`. */
function emitResumable(p: Printer, f: Fn): void {
  const flavor = "." + flavorName[f.flavor], m = toMachine(f.body);
  m.blocks = m.blocks.map(group);
  p.line(`priv fn ${f.name}(${PARAMS}) -> ${V} ${FAILS} {`);
  p.nest(() => {
    p.line(`let g = js.begin(mut vm, env, call, ${flavor})`);
    p.line(`let first = try ${f.name}_go(mut vm, env, call, args, g, .Next, .Undefined)`);
    p.line(`js.began(mut vm, g, ${flavor}, move first)?`);
  });
  p.line("}");
  p.line("");
  p.line(`priv fn ${f.name}_go(${PARAMS}, g: web_js.GeneratorId, mode: js.Mode, sent: ${V}) -> ${V} ${FAILS} {`);
  p.nest(() => {
    p.line("let state = js.state(mut vm, g)");
    for (const v of m.vars) p.line(`let ${v.name}: ${types[v.type]} = ${starts[v.type]}`);
    if (m.vars.length) {
      p.line("if state != 0 {");
      p.nest(() => m.vars.forEach((v, i) => p.line(`${v.name} = js.${loaders[v.type]}(vm, g, ${i})`)));
      p.line("}");
    }
    p.machine(m);
  });
  p.line("}");
}


const flip = (c: Cond): Cond => c.c === "const" ? { c: "const", v: !c.v } : { ...c, not: !c.not };

export function emitUnit(namespace: string, source: string, fns: Fn[]): string {
  const p = new Printer();
  p.line(`namespace ${namespace}`);
  p.line("");
  p.line(`// Translated from ${source} by ts2blood. Changes here are lost when it is translated again.`);
  for (const f of fns) {
    p.line("");
    if (f.jsName && f.jsName !== f.name) p.line(`// JavaScript name: ${f.jsName.replace(/[\r\n]/g, " ")}`);
    if (f.flavor !== "plain") { p.splitting(f.name, f.body, () => emitResumable(p, f)); continue; }
    p.splitting(f.name, f.body, () => {
    p.line(`priv fn ${f.name}(mut vm: web_js.Vm, env: web_js.EnvId, call: js.Call, args: Vec<${V}>) -> ${V} ${FAILS} {`);
    p.nest(() => {
      p.whole(f);
      const last = f.body[f.body.length - 1];
      if (!last || (last.s !== "return" && last.s !== "throw")) p.line(".Undefined");
    });
    p.line("}");
    });
  }
  p.line("");
  p.line(`pub fn dispatch(mut vm: web_js.Vm, id: u32, env: web_js.EnvId, call: js.Call, args: Vec<${V}>) -> ${V} ${FAILS} {`);
  p.nest(() => {
    p.line("match id {");
    p.nest(() => { for (const f of fns) p.line(`${f.id} => ${f.kind === "derived" ? `js.derived_end(mut vm, ${f.name}(mut vm, env, call, args)?)?` : `${f.name}(mut vm, env, call, args)?`}`); p.line("_ => .Undefined"); });
    p.line("}");
  });
  p.line("}");
  p.line("");
  p.line(`pub fn go_on(mut vm: web_js.Vm, id: u32, env: web_js.EnvId, g: web_js.GeneratorId, mode: js.Mode, sent: ${V}) -> ${V} ${FAILS} {`);
  p.nest(() => {
    const stopping = fns.filter((f) => f.flavor !== "plain");
    if (!stopping.length) { p.line(".Undefined"); return; }
    p.line("match id {");
    p.nest(() => { for (const f of stopping) p.line(`${f.id} => ${f.name}_go(mut vm, env, js.no_call(), [], g, mode, sent)?`); p.line("_ => .Undefined"); });
    p.line("}");
  });
  p.line("}");
  return p.lines.join("\n") + "\n";
}

function allStops(list: Stmt[]): Extract<Stmt, { s: "suspend" }>[] {
  return list.flatMap((s) => s.s === "suspend" ? [s] : s.s === "if" ? [...allStops(s.then), ...allStops(s.else)] : s.s === "loop" || s.s === "try" || s.s === "caught" ? allStops(s.body) : []);
}

export interface ProgramUnit {
  file: string; namespace: string; firstId: number; count: number;
  entry?: boolean; // named on the command line
  linked?: boolean; // its second function makes its variables
  order?: number[]; // the files that run when this one is asked for, by position among the program's own files
  commonJs?: string[] | null;
}

/** The program's entry: connects the engine to the translated files. The first `always` units run every time; with `pick`, the first argument chooses one of the others. */
/** `first`: the units that run before the program itself. */
export function emitMain(units: ProgramUnit[], pick: boolean, first = [0]): string {
  const go = (u: ProgramUnit): string => `${u.namespace}.dispatch(mut vm, id, env, call, args)?`;
  const lines = [
    "namespace app", "",
    `priv fn dispatch(mut vm: web_js.Vm, id: u32, env: web_js.EnvId, call: js.Call, args: Vec<${V}>) -> ${V} ${FAILS} {`,
    ...units.map((u) => `    if id < ${u.firstId + u.count} { return ${go(u)} }`),
    "    .Undefined",
    "}", "",
    `priv fn go_on(mut vm: web_js.Vm, id: u32, env: web_js.EnvId, g: web_js.GeneratorId, mode: js.Mode, sent: ${V}) -> ${V} ${FAILS} {`,
    ...units.map((u) => `    if id < ${u.firstId + u.count} { return ${u.namespace}.go_on(mut vm, id, env, g, mode, sent)? }`),
    "    .Undefined",
    "}", "",
    `priv fn run_one(mut vm: web_js.Vm, fid: web_js.FnId, id: u32, env: web_js.EnvId, receiver: ${V}, args: Vec<${V}>, is_construct: bool, new_target: ${V}) -> ${V} ${FAILS} {`,
    "    let call = js.enter(mut vm, fid, receiver, is_construct, new_target)?",
    "    let result = dispatch(mut vm, id, env, call, args)?",
    "    js.leave(call, result)",
    "}", "",
    "priv layer Program: web_js.HostBridge needs { web_js.HostBridge, std.sys.Stdio, std.sys.Clock, System } {",
    "    fn call_host_native(",
    "        mut vm: web_js.Vm,", "        fid: web_js.FnId,", "        native_id: u32,", `        receiver: ${V},`, `        args: Vec<${V}>,`,
    "        is_construct: bool,", `        new_target: ${V},`, `    ) -> ${V} fails { web_js.ExecError } {`,
    "        if native_id >= js.OWN && native_id != web_js.EVALUATE && native_id != web_js.NAMESPACE { return js.host_call(mut vm, native_id, args)? }",
    "        let env = js.closure(vm, fid)",
    "        let before = js.arrive(mut vm, System.place(Spot { a: 0 }, 0, 0))?",
    "        provide { web_js.HostBridge.None, Program } {",
    "            if native_id >= js.OWN {",
    "                let id = if js.arg(args, 0) is .Number(n) { n.to_u32() } else { 0 }",
    "                let did = try { if native_id == web_js.EVALUATE { js.evaluate(mut vm, id)? } else { js.names_of(mut vm, id) } }",
    "                js.depart(mut vm, before)",
    "                return js.result(move did)?",
    "            }",
    "            if native_id >= web_js.GO_ON {",
    "                let (g, mode, sent) = js.resumption(receiver, args, new_target)",
    "                let went = try go_on(mut vm, native_id - web_js.GO_ON, env, g, mode, sent)",
    "                js.depart(mut vm, before)",
    "                return js.result(move went)?",
    "            }",
    "            let done = try run_one(mut vm, fid, native_id, env, receiver, args, is_construct, new_target)",
    "            js.depart(mut vm, before)",
    "            js.result(move done)?",
    "        }",
    "    }",
    "    ..",
    "}", "",
    "@repr(C)",
    "@derive(Copy)",
    "priv struct Limit {",
    "    now: u64",
    "    most: u64",
    "}",
    "@repr(C)",
    "@derive(Copy)",
    "priv struct Spot { a: u64 }",
    "priv extern service System {",
    '    fn set_limit(what: i32, limit: Limit) -> i32 = "setrlimit"',
    // Filling no bytes changes nothing, and answers where the value is: how far down the stack this call is.
    '    fn place(spot: Spot, byte: i32, count: u64) -> u64 = "memset"',
    "}", "",
    "pub fn main() -> u8 {",
    // Linux keeps at least 128 MB free below the stack, and lets a running program use it once the limit is raised.
    "    provide { std.sys.SystemStdio, std.sys.Clock.Live, std.sys.SystemEnv, std.sys.SystemFs, web_js.HostBridge.None, System, Program } {",
    "        let room: u64 = if System.set_limit(3, Limit { now: 125829120, most: 125829120 }) == 0 { 125829120 } else { 8388608 }",
    "        let vm = js.start(js.zone_name())",
    // An eighth is left for built-ins that call themselves.
    "        vm.kept.floor = System.place(Spot { a: 0 }, 0, 0) - room / 8 * 7",
    ...units.map((u, i) => `        js.add_module(mut vm, ${u.firstId}, ${!!u.linked}, [${(u.order ?? [i]).join(", ")}], ${u.commonJs ? `.Some([${["default", ...u.commonJs].map(quote).join(", ")}])` : ".None"})`),
    ...(pick
      ? ["        let start: u32 = match std.os.args()[0] {", ...units.flatMap((u, i) => u.entry ? [`            ${quote(u.file)} => ${i}`] : []), "            _ => return 2", "        }",
         '        if std.os.args().len() > 1 { vm.kept.stress = if std.os.args()[1] == "stress" { 40 } else { 4000 } }']
      : [`        let start: u32 = ${units.findIndex((u) => u.entry)}`]),
    ...first.map((i) => `        if js.run_program(mut vm, ${i}) != 0 { return 1 }`),
    "        js.run_program(mut vm, start)",
    "    }",
    "}",
  ];
  return lines.join("\n") + "\n";
}

export type { Kind };
