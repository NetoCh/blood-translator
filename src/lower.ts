// Turns JavaScript into ordered runtime operations. One JavaScript function becomes one `Fn`.
import ts from "typescript";
import { Refused } from "./load.js";
import { DEFAULT, type Links } from "./modules.js";
import { analyse, FnScope, hidden, isFunctionNode, type Analysis, type Binding, type FunctionNode, type Scope, fieldKey, isDirectEval, isStatic, type Super } from "./scope.js";
import { ends, local, num, raw, text, undef, type Arg, type Atom, type Cond, type Fn, type Kind, type Stmt, type Type, type Flavor } from "./ir.js";

const K = ts.SyntaxKind;

/** Operators whose runtime function answers yes or no. */
const tests: Partial<Record<ts.SyntaxKind, string>> = {
  [K.LessThanToken]: "less", [K.LessThanEqualsToken]: "at_most", [K.GreaterThanToken]: "greater", [K.GreaterThanEqualsToken]: "at_least",
  [K.EqualsEqualsToken]: "loosely_equal", [K.EqualsEqualsEqualsToken]: "equal", [K.InKeyword]: "has", [K.InstanceOfKeyword]: "instance_of",
};
const arithmetic: Partial<Record<ts.SyntaxKind, string>> = {
  [K.PlusToken]: "add", [K.MinusToken]: "sub", [K.AsteriskToken]: "mul", [K.SlashToken]: "div", [K.PercentToken]: "rem", [K.AsteriskAsteriskToken]: "pow",
  [K.AmpersandToken]: "bit_and", [K.BarToken]: "bit_or", [K.CaretToken]: "bit_xor",
  [K.LessThanLessThanToken]: "shl", [K.GreaterThanGreaterThanToken]: "shr", [K.GreaterThanGreaterThanGreaterThanToken]: "ushr",
};
const compound: Partial<Record<ts.SyntaxKind, ts.SyntaxKind>> = {
  [K.PlusEqualsToken]: K.PlusToken, [K.MinusEqualsToken]: K.MinusToken, [K.AsteriskEqualsToken]: K.AsteriskToken, [K.SlashEqualsToken]: K.SlashToken,
  [K.PercentEqualsToken]: K.PercentToken, [K.AsteriskAsteriskEqualsToken]: K.AsteriskAsteriskToken, [K.AmpersandEqualsToken]: K.AmpersandToken,
  [K.BarEqualsToken]: K.BarToken, [K.CaretEqualsToken]: K.CaretToken, [K.LessThanLessThanEqualsToken]: K.LessThanLessThanToken,
  [K.GreaterThanGreaterThanEqualsToken]: K.GreaterThanGreaterThanToken, [K.GreaterThanGreaterThanGreaterThanEqualsToken]: K.GreaterThanGreaterThanGreaterThanToken,
};
const logical = new Set<ts.SyntaxKind>([K.AmpersandAmpersandEqualsToken, K.BarBarEqualsToken, K.QuestionQuestionEqualsToken]);

const reserved = new Set(("as break catch const continue defer else enum errdefer extern fail fails false fn for from if impl in is let linear loop "
  + "match move mut namespace needs priv provide pub requires ensures return self Self service layer bundle struct test trait true try type use view where while with "
  + "js web_js std app vm id env call args jump ret g mode sent state outcome base failure first result assert dbg unsafe region recur spawn yield await async and or not null str bool buf").split(" "));

export function bloodName(name: string): string {
  let out = name.replace(/[^A-Za-z0-9_]/g, "_").replace(/^_+/, "");
  if (!out || /^[0-9]/.test(out)) out = "v" + out;
  out = out[0].toLowerCase() + out.slice(1);
  out = out.slice(0, 80);
  return reserved.has(out) || out.endsWith("_go") ? out + "_" : out; // `f_go` is the second half of a generator `f`
}

export class Names {
  private taken = new Set<string>();
  fresh(base: string): string {
    let name = base;
    for (let i = 2; this.taken.has(name); i++) name = `${base}_${i}`;
    this.taken.add(name);
    return name;
  }
}

export interface Unit { fns: Fn[]; main: Fn }

export function lower(file: ts.SourceFile, where: (n: ts.Node) => string, firstId: number, links: Links | null = null): Unit {
  const unit = new UnitLower(file, where, analyse(file, links), firstId, links);
  return unit.run();
}

class UnitLower {
  fns: Fn[] = [];
  names = new Names();
  constructor(readonly file: ts.SourceFile, readonly where: (n: ts.Node) => string, readonly info: Analysis, readonly firstId: number, readonly links: Links | null) {}
  run(): Unit {
    const main = this.reserve("main", "main", 0, "plain");
    main.flavor = this.info.module.flavor;
    const fl = new FnLower(this, this.info.module, "plain");
    const given = new Map([["this", undef], ["new.target", undef]]);
    if (this.links) {
      // Every file's variables and functions are made before any file runs, because files may import each other in a circle.
      const link = this.reserve("link", "link", 0, "plain"), first = new FnLower(this, this.info.module, "plain");
      first.makeModule(this.links, given);
      link.body = first.finish();
      fl.enterModule(this.links, given);
    } else fl.openScope(this.info.module, given);
    fl.statements(this.file.statements, !this.links);
    main.body = fl.finish();
    return { fns: this.fns, main };
  }
  reserve(blood: string, jsName: string, arity: number, kind: Kind): Fn {
    const fn: Fn = { id: this.firstId + this.fns.length, name: this.names.fresh(blood), jsName, arity, kind, flavor: "plain", body: [] };
    this.fns.push(fn);
    return fn;
  }
  refuse(n: ts.Node, what: string): never { throw new Refused(`${this.where(n)}: blood-translator cannot translate ${what} yet`); }
}

/** Something on the way out of nested statements that `break`, `continue` or `return` has to pass. */
interface Frame {
  t: "loop" | "once" | "finally";
  labels: string[];
  plainBreak: boolean; // an unlabelled `break` stops here
  through: Map<number, () => void>; // jumps that pass here, and how each goes on afterwards
}

/** A place that can be read and written: `x`, `o.x`, `o[k]`, `super.x`, `o.#x`. */
interface Place { read(): Atom; write(v: Atom): void; name?: string }

class FnLower {
  private out: Stmt[] = [];
  private names = new Names();
  private frames: Frame[] = [];
  private env = "env";
  private jumps = 0;
  private usesRet = false;
  private head: Stmt[] = []; // declarations at the top of the function

  constructor(readonly unit: UnitLower, readonly fn: FnScope, readonly kind: Kind) {}

  finish(): Stmt[] {
    const top: Stmt[] = [];
    if (this.jumps) top.push({ s: "let", name: "jump", type: "u32", v: { a: "int", v: 0 } });
    if (this.usesRet) top.push({ s: "let", name: "ret", type: "value", v: undef });
    return [{ s: "turn" }, ...top, ...this.head, ...this.out];
  }

  // ---- building blocks ----

  private emit(s: Stmt): void { this.out.push(s); }
  private temp(): string { return this.names.fresh("t"); }
  private op(fn: string, args: Arg[], type: Type = "value"): string {
    const dst = this.names.fresh(type === "value" ? "t" : type === "scope" ? "scope" : type === "list" ? "list" : "ok");
    this.emit({ s: "op", dst, type, fn, args, declare: true });
    return dst;
  }
  private value(fn: string, args: Arg[]): Atom { return local(this.op(fn, args)); }
  private flag(fn: string, args: Arg[]): Cond { return { c: "flag", name: this.op(fn, args, "bool"), not: false }; }
  private run(fn: string, args: Arg[]): void { this.emit({ s: "op", dst: null, type: "none", fn, args, declare: false }); }
  private block(f: () => void): Stmt[] {
    const saved = this.out, env = this.env;
    this.out = [];
    f();
    const body = this.out;
    this.out = saved;
    this.env = env;
    return body;
  }
  private when(c: Cond, then: () => void, otherwise?: () => void): void {
    this.emit({ s: "if", c, then: this.block(then), else: otherwise ? this.block(otherwise) : [] });
  }
  private slot(v: Atom = undef): string {
    const name = this.temp();
    this.emit({ s: "let", name, type: "value", v });
    return name;
  }
  private set(name: string, v: Atom): void { this.emit({ s: "set", name, v }); }
  private asCond(v: Atom): Cond {
    if (v.a === "flag") return { c: "flag", name: v.name, not: false };
    if (v.a === "bool") return { c: "const", v: v.v };
    return this.flag("truthy", [v]);
  }
  private not(c: Cond): Cond { return c.c === "const" ? { c: "const", v: !c.v } : { ...c, not: !c.not }; }
  private asAtom(c: Cond): Atom {
    if (c.c === "const") return { a: "bool", v: c.v };
    return c.not ? { a: "flag", name: "!" + c.name } : { a: "flag", name: c.name };
  }
  private get scope(): Arg { return raw(this.env); }

  // ---- variables ----

  makeModule(links: Links, given: Map<string, Atom>): void {
    const index: Arg = { a: "int", v: links.index };
    this.env = this.op("module_scope", [index], "scope");
    this.variables(this.unit.info.module, given, "engine");
    this.hoistFunctions(this.unit.file.statements);
    const targets = links.exports.map(([, t]) => t);
    if (targets.length) this.run("module_exports", [index, { a: "texts", items: links.exports.map(([n]) => n) }, raw(`[${targets.map((t) => t.module).join(", ")}]`), { a: "texts", items: targets.map((t) => t.name ?? "") }]);
  }
  enterModule(links: Links, given: Map<string, Atom>): void {
    this.env = this.op("module_env", [{ a: "int", v: links.index }], "scope");
    this.variables(this.unit.info.module, given, "blood");
  }

  /** Creates a scope's variables. Captured ones live in an engine scope, the rest are Blood variables. */
  openScope(scope: Scope, incoming?: Map<string, Atom>): void {
    const inEngine = [...scope.bindings.values()].filter((b) => this.lives(b) === "engine");
    if (inEngine.length) {
      const env = this.names.fresh("scope");
      this.emit({ s: "op", dst: env, type: "scope", fn: "scope", args: [this.scope], declare: true });
      this.env = env;
    }
    this.variables(scope, incoming);
  }
  private variables(scope: Scope, incoming?: Map<string, Atom>, only?: "engine" | "blood"): void {
    for (const b of scope.bindings.values()) {
      if (b.kind === "import" || (only && this.lives(b) !== only)) continue;
      const given = incoming?.get(b.name);
      if (b.kind === "hidden" && !given) continue;
      const late = isLate(b);
      const start: Atom = given ?? (late ? { a: "hole" } : undef);
      if (this.lives(b) === "engine") this.run("declare", [this.scope, text(b.name), start]);
      else {
        b.local = this.names.fresh(bloodName(b.name));
        // A variable never read before its declaration is written where it is declared.
        if (!late || b.early || given) this.emit({ s: "let", name: b.local, type: "value", v: start });
      }
    }
  }
  private lives(b: Binding): "engine" | "blood" {
    return b.captured ? "engine" : "blood";
  }

  private readBinding(b: Binding): Atom {
    if (b.target) {
      const module: Arg = { a: "int", v: b.target.module };
      return b.target.name === null ? this.value("names_of", [module]) : this.value("load_from", [module, text(b.target.name), text(b.name)]);
    }
    const late = isLate(b);
    if (this.lives(b) === "engine") return this.value(late || b.name === hidden.this ? "load_checked" : "load", [this.scope, text(b.name)]);
    if (late && b.early) this.run("check_ready", [local(b.local), text(b.name)]);
    if (b.name === hidden.this && this.kind === "derived") this.run("check_ready", [local(b.local), text("this")]);
    return local(b.local);
  }
  private writeBinding(b: Binding, v: Atom): void {
    if (b.kind === "const" || b.kind === "self" || b.kind === "import") {
      if (b.kind === "const" || b.kind === "import") this.readBinding(b);
      this.run("throw_type_error", [text("Assignment to constant variable.")]);
      return;
    }
    if (this.lives(b) === "engine") { this.run(isLate(b) ? "store_checked" : "store", [this.scope, text(b.name), v]); return; }
    if (b.early) this.run("check_ready", [local(b.local), text(b.name)]);
    this.set(b.local, v);
  }
  /** Runs a declaration: gives the variable its first value. */
  private init(b: Binding, v: Atom): void {
    if (this.lives(b) === "engine") this.run(b.seen && b.kind === "const" ? "declare_const" : "declare", [this.scope, text(b.name), v]);
    else if ((b.kind === "let" || b.kind === "const" || b.kind === "class") && !b.early) this.emit({ s: "let", name: b.local, type: "value", v });
    else this.set(b.local, v);
  }
  private binding(n: ts.Node): Binding | null {
    const b = this.unit.info.uses.get(n);
    if (b === undefined) this.unit.refuse(n, `this use of ${n.getText(this.unit.file)}`);
    return b;
  }

  // ---- functions ----

  makeFunction(n: FunctionNode, jsName: string, kind: Kind): Atom {
    const outer = ts.isFunctionExpression(n) && n.name ? this.unit.info.scopes.get(n.name)! : null;
    const selfBinding = outer?.bindings.get((n as ts.FunctionExpression).name!.text);
    const saved = this.env;
    if (selfBinding?.captured) {
      this.env = this.names.fresh("scope");
      this.emit({ s: "op", dst: this.env, type: "scope", fn: "scope", args: [raw(saved)], declare: true });
    }
    const fn = this.unit.reserve(bloodName(jsName || (kind === "arrow" ? "arrow" : "anonymous")), jsName, arity(n.parameters), kind);
    fn.flavor = (this.unit.info.scopes.get(n) as FnScope).flavor;
    fn.body = lowerFunction(this.unit, n, kind);
    const stops = fn.flavor !== "plain";
    const f = this.value("function", [{ a: "int", v: fn.id }, text(jsName), { a: "int", v: fn.arity }, this.scope, raw(stops ? ".Method" : "." + kindName[kind])]);
    if (stops) this.run("resumable", [f, raw("." + flavorName[fn.flavor])]);
    if (selfBinding?.captured) this.run(selfBinding.seen ? "declare_const" : "declare", [this.scope, text(selfBinding.name), f]);
    this.env = saved;
    return f;
  }

  passToParent(): Stmt[] {
    const callee = local("call.callee");
    const v = this.value("super_construct", [this.value("super_constructor", [callee]), callee, raw("args"), local("call.target")]);
    this.run("init_fields", [callee, v]);
    this.emit({ s: "return", v });
    return this.finish();
  }

  argumentsObject(): Atom { return this.value("arguments", [raw("args")]); }

  parameters(n: FunctionNode): void {
    n.parameters.forEach((p, i) => {
      const got = p.dotDotDotToken ? this.value("rest_args", [raw("args"), { a: "int", v: i }]) : this.value("arg", [raw("args"), { a: "int", v: i }]);
      this.bindPattern(p.name, p.initializer ? this.withDefault(got, p.initializer, nameOf(p.name)) : got, (id, v) => this.init(this.binding(id)!, v));
    });
  }

  // ---- statements ----

  hoistFunctions(list: readonly ts.Statement[]): void {
    for (const s of list) if (ts.isFunctionDeclaration(s) && s.body) this.init(this.declared(s.name), this.makeFunction(s, s.name?.text ?? "default", "plain"));
  }
  /** The variable of a declaration; `export default` without a name has one of its own. */
  private declared(name: ts.Identifier | undefined): Binding { return name ? this.binding(name)! : this.unit.info.module.bindings.get(DEFAULT)!; }
  statements(list: readonly ts.Statement[], hoists = true): void {
    if (hoists) this.hoistFunctions(list);
    for (const s of list) {
      if (ends(this.out)) return;
      this.statement(s);
    }
  }

  private statement(s: ts.Statement, labels: string[] = []): void {
    if (ts.isExpressionStatement(s)) { this.effect(s.expression); return; }
    if (ts.isVariableStatement(s)) return this.declarations(s.declarationList);
    if (ts.isFunctionDeclaration(s) || ts.isEmptyStatement(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s)) return;
    if (s.kind === K.DebuggerStatement) return;
    if (ts.isExportDeclaration(s) && !s.moduleSpecifier && s.exportClause && ts.isNamedExports(s.exportClause) && !s.exportClause.elements.length) return;
    if (ts.isIfStatement(s)) {
      return this.branch(s.expression, () => this.nested(s.thenStatement), s.elseStatement ? () => this.nested(s.elseStatement!) : undefined);
    }
    if (ts.isBlock(s)) {
      if (labels.length) return this.once(labels, false, () => this.blockStatement(s));
      const body = this.block(() => this.blockStatement(s));
      this.out.push(...body);
      return;
    }
    if (ts.isReturnStatement(s)) return this.returnValue(s.expression);
    if (ts.isThrowStatement(s)) { this.emit({ s: "throw", v: this.expr(s.expression) }); return; }
    if (ts.isWhileStatement(s)) return this.loop(labels, () => { this.exitUnless(s.expression); this.nested(s.statement); });
    if (ts.isDoStatement(s)) {
      const first = this.firstFlag();
      return this.loop(labels, () => {
        this.when({ c: "flag", name: first, not: false }, () => this.emit({ s: "set", name: first, v: raw("false") }), () => this.exitUnless(s.expression));
        this.nested(s.statement);
      });
    }
    if (ts.isForStatement(s)) return this.forLoop(s, labels);
    if (ts.isForOfStatement(s)) return this.forOf(s, labels);
    if (ts.isForInStatement(s)) return this.forIn(s, labels);
    if (ts.isSwitchStatement(s)) return this.switchStatement(s, labels);
    if (ts.isTryStatement(s)) return labels.length ? this.once(labels, false, () => this.tryStatement(s)) : this.tryStatement(s);
    if (ts.isLabeledStatement(s)) return this.labelled(s, labels);
    if (ts.isBreakStatement(s)) return this.jump(s.label?.text, "break");
    if (ts.isContinueStatement(s)) return this.jump(s.label?.text, "continue");
    if (ts.isClassDeclaration(s)) { this.init(this.declared(s.name), this.classValue(s, s.name?.text ?? "default")); return; }
    if (this.unit.links && (ts.isImportDeclaration(s) || ts.isExportDeclaration(s))) return; // see modules.ts
    if (this.unit.links && ts.isExportAssignment(s) && !s.isExportEquals) { this.init(this.declared(undefined), this.named(s.expression, "default")); return; }
    if (ts.isImportDeclaration(s) || ts.isExportDeclaration(s) || ts.isExportAssignment(s)) this.unit.refuse(s, "imports and exports here");
    this.unit.refuse(s, K[s.kind]);
  }

  private labelled(s: ts.LabeledStatement, labels: string[]): void {
    const all = [...labels, s.label.text];
    const inner = s.statement;
    if (ts.isIterationStatement(inner, false) || ts.isLabeledStatement(inner) || ts.isBlock(inner) || ts.isSwitchStatement(inner) || ts.isTryStatement(inner)) return this.statement(inner, all);
    this.once(all, false, () => this.nested(inner));
  }

  private nested(s: ts.Statement): void { if (ts.isBlock(s)) this.blockStatement(s); else this.statement(s); }
  private blockStatement(s: ts.Block): void {
    const env = this.env;
    this.openScope(this.unit.info.scopes.get(s)!);
    this.statements(s.statements);
    this.env = env;
  }

  private declarations(list: ts.VariableDeclarationList): void {
    const scoped = !!(list.flags & ts.NodeFlags.BlockScoped);
    for (const d of list.declarations) {
      if (!d.initializer) {
        if (scoped) this.init(this.binding(d.name)!, undef);
        continue;
      }
      if (ts.isIdentifier(d.name)) {
        const v = this.named(d.initializer, d.name.text);
        const b = this.binding(d.name)!;
        if (scoped) this.init(b, v); else this.writeBinding(b, v);
      } else this.bindPattern(d.name, this.expr(d.initializer), (id, v) => scoped ? this.init(this.binding(id)!, v) : this.writeBinding(this.binding(id)!, v));
    }
  }

  private branch(test: ts.Expression, then: () => void, otherwise?: () => void): void { this.when(this.cond(test), then, otherwise); }
  private exitUnless(test: ts.Expression): void {
    const c = this.not(this.cond(test));
    if (c.c === "const" && !c.v) return;
    this.when(c, () => this.emit({ s: "break" }));
  }
  private firstFlag(): string {
    const first = this.names.fresh("first");
    this.emit({ s: "let", name: first, type: "bool", v: raw("true") });
    return first;
  }

  // ---- jumps ----

  private enter(frame: Frame, body: () => void): void {
    this.frames.push(frame);
    const inner = this.block(() => { if (frame.t === "loop") this.emit({ s: "turn" }); body(); });
    this.frames.pop();
    if (frame.t !== "loop" && !ends(inner)) inner.push({ s: "break" });
    this.emit({ s: "loop", body: inner });
  }
  private after(frame: Frame): void {
    for (const [code, go] of frame.through)
      this.emit({ s: "if", c: { c: "flag", name: `jump == ${code}`, not: false }, then: this.block(() => { this.emit({ s: "set", name: "jump", v: { a: "int", v: 0 } }); go(); }), else: [] });
  }
  private loop(labels: string[], body: () => void): void {
    const frame: Frame = { t: "loop", labels, plainBreak: true, through: new Map() };
    this.enter(frame, body);
    this.after(frame);
  }
  /** A block that `break` can leave: a Blood loop that runs once. */
  private once(labels: string[], plainBreak: boolean, body: () => void): void {
    const frame: Frame = { t: "once", labels, plainBreak, through: new Map() };
    this.enter(frame, body);
    this.after(frame);
  }
  private jump(label: string | undefined, how: "break" | "continue"): void {
    let at = this.frames.length - 1;
    while (label !== undefined ? !this.frames[at].labels.includes(label) : how === "continue" ? this.frames[at].t !== "loop" : !this.frames[at].plainBreak) at--;
    this.jumpTo(this.frames[at], how);
  }
  private jumpTo(target: Frame, how: "break" | "continue"): void {
    const inner = this.frames[this.frames.length - 1];
    if (inner === target) { this.emit({ s: how }); return; }
    this.pass(inner, () => this.jumpTo(target, how));
  }
  private pass(inner: Frame, go: () => void): void {
    const code = ++this.jumps;
    inner.through.set(code, go);
    this.emit({ s: "set", name: "jump", v: { a: "int", v: code } });
    this.emit({ s: "break" });
  }
  private leave(v: Atom): void {
    if (!this.frames.some((f) => f.t === "finally")) {
      // Only now, because a `finally` may still call `super()`.
      if (this.kind === "derived") v = this.value("derived_result", [v, this.selfNow()]);
      this.emit({ s: "return", v });
      return;
    }
    this.usesRet = true;
    if (!(v.a === "local" && v.name === "ret")) this.set("ret", v);
    this.pass(this.frames[this.frames.length - 1], () => this.leave(local("ret")));
  }
  /** `this` in a derived constructor, or a hole if `super()` hasn't run. */
  private selfNow(): Atom {
    const b = this.fn.bindings.get(hidden.this)!;
    return this.lives(b) === "engine" ? this.value("load", [this.scope, text("this")]) : b.local ? local(b.local) : { a: "hole" };
  }
  returnValue(e: ts.Expression | undefined): void {
    const v = e ? this.expr(e) : undef;
    this.leave(e && this.fn.flavor === "asyncGenerator" ? this.wait(v) : v);
  }

  // ---- stopping and going on ----

  private suspend(how: "start" | "yield" | "await", v: Atom): string {
    const dst = this.temp();
    this.emit({ s: "suspend", how, v, dst, env: this.env });
    return dst;
  }
  /** Stops until the caller of a generator asks for its first value. */
  start(): void { this.suspend("start", undef); }
  private wait(v: Atom): Atom {
    const got = local(this.suspend("await", v));
    this.when({ c: "flag", name: "mode == .Throw", not: false }, () => this.emit({ s: "throw", v: got }));
    return got;
  }
  private yieldValue(e: ts.YieldExpression): Atom {
    const isAsync = this.fn.flavor === "asyncGenerator";
    if (e.asteriskToken) return this.delegate(e, isAsync);
    const v = e.expression ? this.expr(e.expression) : undef;
    const got = local(this.suspend("yield", isAsync ? this.wait(v) : v));
    this.when({ c: "flag", name: "mode == .Throw", not: false }, () => this.emit({ s: "throw", v: got }));
    this.when({ c: "flag", name: "mode == .Return", not: false }, () => this.leave(got));
    return got;
  }
  /** `yield*`: passes values, errors and early returns between the caller and another iterator. */
  private delegate(e: ts.YieldExpression, isAsync: boolean): Atom {
    const it = this.value(isAsync ? "iterate_async" : "iterate", [this.expr(e.expression!)]);
    const sent = this.slot();
    const how = this.names.fresh("how");
    this.emit({ s: "let", name: how, type: "u32", v: { a: "int", v: 0 } });
    this.loop([], () => {
      let r = this.value("delegate", [it, raw(how), local(sent)]);
      if (isAsync) r = this.wait(r);
      this.when(this.flag("delegate_done", [it, r]), () => this.emit({ s: "break" }));
      const got = local(this.suspend("yield", this.value("current", [it])));
      this.set(sent, got);
      this.emit({ s: "set", name: how, v: raw("js.how(mode)") });
    });
    const v = this.value("current", [it]);
    this.when({ c: "flag", name: `${how} == 2`, not: false }, () => this.leave(v));
    return v;
  }
  private closeAsync(it: Atom, result: string): void {
    const closing = this.value("async_close", [it, raw(result)]);
    this.when(this.flag("is_present", [closing]), () => {
      const closed = this.names.fresh("result");
      this.emit({ s: "try", result: closed, body: this.block(() => this.run("check_closed", [this.wait(closing)])) });
      this.emit({ s: "rethrow", result });
      this.emit({ s: "rethrow", result: closed });
    });
  }
  endOfConstructor(): void { if (this.kind === "derived" && !ends(this.out)) this.leave(undef); }

  // ---- loops ----

  private forLoop(s: ts.ForStatement, labels: string[]): void {
    const scope = this.unit.info.scopes.get(s)!;
    const outerEnv = this.env;
    this.openScope(scope);
    const copies = this.env !== outerEnv;
    if (s.initializer) { if (ts.isVariableDeclarationList(s.initializer)) this.declarations(s.initializer); else this.effect(s.initializer); }
    const env = this.env;
    const first = s.incrementor ? this.firstFlag() : null;
    this.loop(labels, () => {
      // Every turn has its own copy of the loop's variables, for functions that keep them.
      if (copies) this.emit({ s: "op", dst: env, type: "scope", fn: "next_turn", args: [raw(env)], declare: false });
      if (first) this.when({ c: "flag", name: first, not: false }, () => this.emit({ s: "set", name: first, v: raw("false") }), () => this.effect(s.incrementor!));
      if (s.condition) this.exitUnless(s.condition);
      this.nested(s.statement);
    });
    this.env = outerEnv;
  }

  private loopTarget(s: ts.ForOfStatement | ts.ForInStatement, v: Atom): void {
    const target = s.initializer;
    if (ts.isVariableDeclarationList(target)) {
      const scoped = !!(target.flags & ts.NodeFlags.BlockScoped);
      this.bindPattern(target.declarations[0].name, v, (id, x) => scoped ? this.init(this.binding(id)!, x) : this.writeBinding(this.binding(id)!, x));
    } else this.assignTo(target, v);
  }

  private forOf(s: ts.ForOfStatement, labels: string[]): void {
    const scope = this.unit.info.scopes.get(s)!, waits = !!s.awaitModifier;
    const it = this.value(waits ? "iterate_async" : "iterate", [this.headValue(s, scope)]);
    // Leaving early closes the iterator, like `finally`, but only on the way out.
    const outer: Frame = { t: "finally", labels: [], plainBreak: false, through: new Map() };
    const frame: Frame = { t: "loop", labels, plainBreak: true, through: new Map() };
    const result = this.names.fresh("result");
    const body = this.block(() => {
      this.frames.push(outer);
      this.frames.push(frame);
      const turn = this.block(() => {
        this.emit({ s: "turn" });
        const more = waits ? this.flag("async_step", [it, this.wait(this.value("async_next", [it, undef]))]) : this.flag("step", [it]);
        this.when(this.not(more), () => this.emit({ s: "break" }));
        const v = this.value("current", [it]);
        this.openScope(scope);
        this.loopTarget(s, v);
        this.nested(s.statement);
      });
      this.frames.pop();
      this.emit({ s: "loop", body: turn });
      this.after(frame);
      this.frames.pop();
    });
    this.emit({ s: "try", result, body: outer.through.size ? [{ s: "loop", body: ends(body) ? body : [...body, { s: "break" }] }] : body });
    if (waits) this.closeAsync(it, result); else this.run("close_iterator", [it, raw(result)]);
    this.emit({ s: "rethrow", result });
    this.after(outer);
  }

  /** The value a for-in or for-of loop walks, read while its own variables aren't ready yet. */
  private headValue(s: ts.ForOfStatement | ts.ForInStatement, scope: Scope): Atom {
    const names = ts.isVariableDeclarationList(s.initializer) && [...scope.bindings.values()].some((b) => b.captured || b.early);
    if (!names) return this.expr(s.expression);
    const env = this.env;
    this.openScope(scope);
    const v = this.expr(s.expression);
    this.env = env;
    return v;
  }

  private forIn(s: ts.ForInStatement, labels: string[]): void {
    const scope = this.unit.info.scopes.get(s)!;
    const target = this.keep(this.headValue(s, scope));
    const keys = this.value("keys_of", [target]);
    this.loop(labels, () => {
      this.when(this.not(this.flag("next_key", [keys, target])), () => this.emit({ s: "break" }));
      const key = this.value("current", [keys]);
      this.openScope(scope);
      this.loopTarget(s, key);
      this.nested(s.statement);
    });
  }

  private switchStatement(s: ts.SwitchStatement, labels: string[]): void {
    const v = this.keep(this.expr(s.expression));
    const clauses = s.caseBlock.clauses;
    const fallback = clauses.findIndex((c) => ts.isDefaultClause(c));
    const env = this.env;
    this.openScope(this.unit.info.scopes.get(s.caseBlock)!);
    const at = this.names.fresh("case");
    this.emit({ s: "let", name: at, type: "u32", v: { a: "int", v: fallback < 0 ? clauses.length : fallback } });
    const test = (i: number): void => {
      while (i < clauses.length && !ts.isCaseClause(clauses[i])) i++;
      if (i >= clauses.length) return;
      const c = this.flag("equal", [v, this.expr((clauses[i] as ts.CaseClause).expression)]);
      this.when(c, () => this.emit({ s: "set", name: at, v: { a: "int", v: i } }), () => test(i + 1));
    };
    test(0);
    // Function declarations in any `case` exist for the whole switch.
    const all = clauses.flatMap((c) => [...c.statements]);
    for (const f of all) if (ts.isFunctionDeclaration(f) && f.body) this.init(this.binding(f.name!)!, this.makeFunction(f, f.name!.text, "plain"));
    this.once(labels, true, () => clauses.forEach((c, i) => {
      if (ends(this.out)) return;
      if (c.statements.length) this.when({ c: "flag", name: `${at} <= ${i}`, not: false }, () => { for (const x of c.statements) { if (ends(this.out)) return; this.statement(x); } });
    }));
    this.env = env;
  }

  private tryStatement(s: ts.TryStatement): void {
    const result = this.names.fresh("result");
    const guard: Frame | null = s.finallyBlock ? { t: "finally", labels: [], plainBreak: false, through: new Map() } : null;
    const guarded = (f: () => void): Stmt[] => {
      if (!guard) return this.block(f);
      return this.block(() => this.enter(guard, f));
    };
    this.emit({ s: "try", result, body: guarded(() => this.blockStatement(s.tryBlock)) });
    if (s.catchClause) {
      const c = s.catchClause;
      const name = this.names.fresh("caught");
      const handler = (): void => {
        const env = this.env;
        this.openScope(this.unit.info.scopes.get(c)!);
        if (c.variableDeclaration) this.bindPattern(c.variableDeclaration.name, local(name), (id, v) => this.init(this.binding(id)!, v));
        this.blockStatement(c.block);
        this.env = env;
      };
      const body = guard ? [{ s: "try", result: "=" + result, body: guarded(handler) } as Stmt] : this.block(handler);
      this.emit({ s: "caught", result, name, body });
    }
    if (!s.finallyBlock) return;
    const held = guard!.through.size ? this.names.fresh("held") : null;
    if (held) {
      this.emit({ s: "let", name: held, type: "u32", v: raw("jump") });
      this.emit({ s: "set", name: "jump", v: { a: "int", v: 0 } });
    }
    const kept = held && this.usesRet ? this.slot(local("ret")) : null;
    const last = this.block(() => this.blockStatement(s.finallyBlock!));
    this.out.push(...last);
    if (ends(this.out)) return;
    if (held) this.emit({ s: "set", name: "jump", v: raw(held) });
    if (kept) this.set("ret", local(kept));
    this.emit({ s: "rethrow", result });
    this.after(guard!);
  }

  // ---- expressions ----

  private effect(e: ts.Expression): void {
    if (ts.isParenthesizedExpression(e)) return this.effect(e.expression);
    if (ts.isPostfixUnaryExpression(e)) { this.update(e.operand, e.operator, true); return; }
    if (ts.isBinaryExpression(e) && e.operatorToken.kind === K.CommaToken) { this.effect(e.left); this.effect(e.right); return; }
    if (ts.isBinaryExpression(e) && (e.operatorToken.kind === K.AmpersandAmpersandToken || e.operatorToken.kind === K.BarBarToken)) {
      const c = this.cond(e.left);
      return this.when(e.operatorToken.kind === K.AmpersandAmpersandToken ? c : this.not(c), () => this.effect(e.right));
    }
    if (ts.isConditionalExpression(e)) return this.branch(e.condition, () => this.effect(e.whenTrue), () => this.effect(e.whenFalse));
    this.expr(e);
  }

  /** Evaluates to yes or no, without making a JavaScript value where none is needed. */
  private cond(e: ts.Expression): Cond {
    if (ts.isParenthesizedExpression(e)) return this.cond(e.expression);
    if (ts.isPrefixUnaryExpression(e) && e.operator === K.ExclamationToken) return this.not(this.cond(e.operand));
    if (e.kind === K.TrueKeyword || e.kind === K.FalseKeyword) return { c: "const", v: e.kind === K.TrueKeyword };
    if (ts.isBinaryExpression(e)) {
      const k = e.operatorToken.kind;
      if (k === K.ExclamationEqualsEqualsToken || k === K.ExclamationEqualsToken) {
        const [l, r] = this.operands([e.left, e.right]);
        return this.not(this.flag(k === K.ExclamationEqualsEqualsToken ? "equal" : "loosely_equal", [l, r]));
      }
      if (k === K.InKeyword && ts.isPrivateIdentifier(e.left)) { const key = this.readBinding(this.binding(e.left)!); return this.flag("has_private", [this.expr(e.right), key]); }
      if (tests[k]) return this.flag(tests[k]!, this.operands([e.left, e.right]));
      if (k === K.AmpersandAmpersandToken || k === K.BarBarToken) {
        const both = this.names.fresh("both");
        const left = this.cond(e.left);
        this.emit({ s: "let", name: both, type: "bool", v: raw(k === K.BarBarToken ? "true" : "false") });
        this.when(k === K.AmpersandAmpersandToken ? left : this.not(left), () => {
          const right = this.asAtom(this.cond(e.right));
          this.emit({ s: "set", name: both, v: raw(right.a === "bool" ? String(right.v) : (right as { name: string }).name) });
        });
        return { c: "flag", name: both, not: false };
      }
    }
    return this.asCond(this.expr(e));
  }

  /** Evaluates several expressions in order. Each keeps the value it had, even if a later one changes a variable. */
  private operands(list: ts.Expression[]): Atom[] {
    return list.map((e, i) => {
      const v = this.expr(e);
      return this.mayChange(v, list.slice(i + 1)) ? this.keep(v) : v;
    });
  }
  private mayChange(v: Atom, later: ts.Node[]): boolean {
    if (v.a !== "local") return false;
    const owner = [...this.unit.info.uses.values()].find((b) => b && b.scope.fn === this.fn && b.local === v.name);
    return !!owner && later.some((n) => this.assigns(n, owner));
  }
  private assigns(n: ts.Node, b: Binding): boolean {
    if (isFunctionNode(n)) return false;
    if (ts.isIdentifier(n)) return this.unit.info.uses.get(n) === b && isTarget(n);
    return !!ts.forEachChild(n, (c) => this.assigns(c, b) || undefined);
  }
  private keep(v: Atom): Atom { return v.a === "local" || v.a === "flag" ? local(this.slot(v)) : v; }

  private named(e: ts.Expression, name: string): Atom {
    let inner = e;
    while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
    if (inner === e || !ts.isBinaryExpression(inner)) {
      if (ts.isArrowFunction(inner)) return this.makeFunction(inner, name, "arrow");
      if (ts.isFunctionExpression(inner) && !inner.name) return this.makeFunction(inner, name, "plain");
      if (ts.isClassExpression(inner) && !inner.name) return this.classValue(inner, name);
    }
    return this.expr(e);
  }

  private withDefault(v: Atom, initializer: ts.Expression, name: string | undefined): Atom {
    const slot = this.slot(v);
    this.when(this.flag("is_undefined", [local(slot)]), () => this.set(slot, name === undefined ? this.expr(initializer) : this.named(initializer, name)));
    return local(slot);
  }

  expr(e: ts.Expression): Atom {
    if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) return this.expr(e.expression);
    if (ts.isNumericLiteral(e)) return num(Number(e.text));
    if (ts.isStringLiteralLike(e)) return this.value("text", [text(e.text)]);
    if (ts.isBigIntLiteral(e)) return this.value("bigint", [text(ts.isBigIntLiteral(e) ? e.text.slice(0, -1) : "")]);
    if (ts.isRegularExpressionLiteral(e)) { const end = e.text.lastIndexOf("/"); return this.value("regexp", [text(e.text.slice(1, end)), text(e.text.slice(end + 1))]); }
    switch (e.kind) {
      case K.TrueKeyword: return { a: "bool", v: true };
      case K.FalseKeyword: return { a: "bool", v: false };
      case K.NullKeyword: return { a: "null" };
      case K.ThisKeyword: return this.readBinding(this.binding(e)!);
    }
    if (ts.isIdentifier(e)) {
      const b = this.binding(e);
      if (b) return this.readBinding(b);
      return e.text === "undefined" ? undef : this.value("global", [text(e.text)]);
    }
    if (ts.isTemplateExpression(e)) {
      const slots = e.templateSpans.map((s) => s.expression);
      // Each value becomes text before the next one is evaluated.
      const parts: Atom[] = slots.map((x) => this.value("to_text", [this.expr(x)]));
      return this.value("join", [{ a: "texts", items: [e.head.text, ...e.templateSpans.map((s) => s.literal.text)] }, { a: "list", items: parts }]);
    }
    if (ts.isTaggedTemplateExpression(e)) return this.taggedTemplate(e);
    if (ts.isFunctionExpression(e)) return this.makeFunction(e, e.name?.text ?? "", "plain");
    if (ts.isArrowFunction(e)) return this.makeFunction(e, "", "arrow");
    if (ts.isClassExpression(e)) return this.classValue(e, e.name?.text ?? "");
    if (ts.isArrayLiteralExpression(e)) return this.arrayLiteral(e);
    if (ts.isObjectLiteralExpression(e)) return this.objectLiteral(e);
    if (ts.isConditionalExpression(e)) {
      const slot = this.slot();
      this.branch(e.condition, () => this.set(slot, this.expr(e.whenTrue)), () => this.set(slot, this.expr(e.whenFalse)));
      return local(slot);
    }
    if (ts.isBinaryExpression(e)) return this.binary(e);
    if (ts.isPrefixUnaryExpression(e)) {
      if (e.operator === K.PlusPlusToken || e.operator === K.MinusMinusToken) return this.update(e.operand, e.operator, false);
      if (e.operator === K.ExclamationToken) return this.asAtom(this.cond(e));
      if (e.operator === K.MinusToken && ts.isNumericLiteral(e.operand)) return num(-Number(e.operand.text));
      return this.value(e.operator === K.MinusToken ? "negate" : e.operator === K.PlusToken ? "to_number" : "bit_not", [this.expr(e.operand)]);
    }
    if (ts.isPostfixUnaryExpression(e)) return this.update(e.operand, e.operator, true);
    if (ts.isTypeOfExpression(e)) {
      let x: ts.Expression = e.expression;
      while (ts.isParenthesizedExpression(x)) x = x.expression;
      if (ts.isIdentifier(x) && x.text === "require" && this.unit.links?.commonJs && this.binding(x) === null) return this.value("text", [text("function")]); // old packages check this
      if (ts.isIdentifier(x) && this.binding(x) === null) return this.value("type_of_global", [text(x.text)]);
      return this.value("type_of", [this.expr(x)]);
    }
    if (ts.isVoidExpression(e)) { this.effect(e.expression); return undef; }
    if (ts.isDeleteExpression(e)) return this.deletion(e);
    if (ts.isNewExpression(e)) {
      const f = this.keepIfNeeded(this.expr(e.expression), e.arguments ?? []);
      return this.value("construct", [f, this.args(e.arguments ?? []), text(e.expression.getText(this.unit.file))]);
    }
    if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) || ts.isCallExpression(e)) return this.chain(e);
    if (ts.isMetaProperty(e) && e.keywordToken === K.NewKeyword) return this.readBinding(this.binding(e)!);
    if (ts.isMetaProperty(e) && e.name.text === "meta" && this.unit.links) return this.value("import_meta", [{ a: "int", v: this.unit.links.index }, text(this.unit.links.file), text(this.unit.links.file.replace(/\/[^/]*$/, ""))]);
    if (ts.isAwaitExpression(e)) return this.wait(this.expr(e.expression));
    if (ts.isYieldExpression(e)) return this.yieldValue(e);
    this.unit.refuse(e, K[e.kind]);
  }
  private keepIfNeeded(v: Atom, later: readonly ts.Node[]): Atom { return this.mayChange(v, [...later]) ? this.keep(v) : v; }

  private binary(e: ts.BinaryExpression): Atom {
    const k = e.operatorToken.kind;
    if (k === K.CommaToken) { this.effect(e.left); return this.expr(e.right); }
    if (k === K.EqualsToken) return this.assignment(e.left, e.right);
    if (k === K.AmpersandAmpersandToken || k === K.BarBarToken || k === K.QuestionQuestionToken) {
      const slot = this.slot(this.expr(e.left));
      this.when(this.wantsRight(k, local(slot)), () => this.set(slot, this.expr(e.right)));
      return local(slot);
    }
    if (logical.has(k)) {
      const place = this.place(e.left);
      const slot = this.slot(place.read());
      const plain = k === K.AmpersandAmpersandEqualsToken ? K.AmpersandAmpersandToken : k === K.BarBarEqualsToken ? K.BarBarToken : K.QuestionQuestionToken;
      this.when(this.wantsRight(plain, local(slot)), () => {
        this.set(slot, ts.isIdentifier(e.left) ? this.named(e.right, e.left.text) : this.expr(e.right));
        place.write(local(slot));
      });
      return local(slot);
    }
    if (compound[k]) {
      const place = this.place(e.left);
      const old = this.keepIfNeeded(place.read(), [e.right]);
      const v = this.value(arithmetic[compound[k]!]!, [old, this.expr(e.right)]);
      place.write(v);
      return v;
    }
    if (arithmetic[k]) return this.value(arithmetic[k]!, this.operands([e.left, e.right]));
    return this.asAtom(this.cond(e));
  }
  private wantsRight(k: ts.SyntaxKind, v: Atom): Cond {
    if (k === K.QuestionQuestionToken) return this.flag("is_nullish", [v]);
    const c = this.asCond(v);
    return k === K.AmpersandAmpersandToken ? c : this.not(c);
  }

  private assignment(target: ts.Expression, source: ts.Expression): Atom {
    const plain = ts.isIdentifier(target); // `(f) = () => {}` gives no name
    while (ts.isParenthesizedExpression(target)) target = target.expression;
    if (ts.isArrayLiteralExpression(target) || ts.isObjectLiteralExpression(target)) { const v = this.expr(source); this.assignTo(target, v); return v; }
    const place = this.place(target, [source]);
    const v = plain && ts.isIdentifier(target) ? this.named(source, target.text) : this.expr(source);
    place.write(v);
    return v;
  }

  private update(target: ts.Expression, operator: ts.SyntaxKind, post: boolean): Atom {
    const place = this.place(target);
    const old = this.value("to_numeric", [place.read()]);
    const v = this.value(operator === K.PlusPlusToken ? "increment" : "decrement", [old]);
    place.write(v);
    return post ? old : v;
  }

  private place(e: ts.Expression, later: ts.Node[] = []): Place {
    while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
    if (ts.isIdentifier(e)) {
      const b = this.binding(e), name = e.text;
      if (b) return { read: () => this.readBinding(b), write: (v) => this.writeBinding(b, v) };
      return { read: () => this.value("global", [text(name)]), write: (v) => this.run("set_global", [text(name), v]) };
    }
    const sup = this.unit.info.supers.get(e);
    if (sup) {
      const self = this.readBinding(sup.self), callee = this.readBinding(sup.callee);
      const key = this.superKey(e as ts.PropertyAccessExpression);
      return { read: () => this.value("super_get", [callee, self, key]), write: (v) => this.run("super_set", [callee, self, key, v]) };
    }
    if (ts.isPropertyAccessExpression(e)) {
      const o = this.keepIfNeeded(this.expr(e.expression), later);
      if (ts.isPrivateIdentifier(e.name)) {
        const key = this.readBinding(this.binding(e.name)!);
        return { read: () => this.value("get_private", [o, key]), write: (v) => this.run("set_private", [o, key, v]) };
      }
      const key = text(e.name.text);
      return { read: () => this.value("get", [o, key]), write: (v) => this.run("set", [o, key, v]) };
    }
    if (ts.isElementAccessExpression(e)) {
      const o = this.keepIfNeeded(this.expr(e.expression), [e.argumentExpression, ...later]);
      const k = this.keepIfNeeded(this.expr(e.argumentExpression), later);
      let ready = k;
      return {
        // Reading and writing the same place turns the key into a name only once.
        read: () => { ready = this.value("element_key", [o, k]); return this.value("get_at", [o, ready]); },
        write: (v) => this.run("set_at", [o, ready, v]),
      };
    }
    this.unit.refuse(e, `assigning to ${K[e.kind]}`);
  }
  private superKey(e: ts.PropertyAccessExpression | ts.ElementAccessExpression): Atom {
    return ts.isPropertyAccessExpression(e) ? this.value("text", [text(e.name.text)]) : this.expr(e.argumentExpression);
  }

  // ---- property access and calls, with `?.` ----

  private chain(e: ts.Expression): Atom {
    return e.flags & ts.NodeFlags.OptionalChain ? this.whole(e).v : this.link(e, null).v;
  }
  /** A complete chain. In `(a?.b)()` its object is still what `b` is called on. */
  private whole(e: ts.Expression): { v: Atom; self: Atom } {
    const slot = this.slot(), owner = ts.isParenthesizedExpression(e.parent) ? this.slot() : null;
    this.once([], false, () => {
      const stop = (v: Atom): void => this.when(this.flag("is_nullish", [v]), () => this.emit({ s: "break" }));
      const got = this.link(e, stop);
      if (owner) this.set(owner, got.self);
      this.set(slot, got.v);
    });
    return { v: local(slot), self: owner ? local(owner) : undef };
  }

  /** One step of `a.b(c)?.d`. `self` is the object a method was read from. */
  private link(e: ts.Expression, stop: ((v: Atom) => void) | null): { v: Atom; self: Atom } {
    const inChain = stop && !!(e.flags & ts.NodeFlags.OptionalChain);
    const sub = (x: ts.Expression): { v: Atom; self: Atom } =>
      (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x) || ts.isCallExpression(x)) && (inChain || !(x.flags & ts.NodeFlags.OptionalChain))
        ? this.link(x, stop)
        : ts.isParenthesizedExpression(x) ? hasChain(x) ? this.whole(bare(x)) : sub(x.expression)
        : { v: this.expr(x), self: undef };
    const guard = (v: Atom, dot: ts.QuestionDotToken | undefined): void => { if (dot) stop!(v); };
    const sup = this.unit.info.supers.get(e);
    if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) {
      if (sup) {
        const self = this.readBinding(sup.self), callee = this.readBinding(sup.callee);
        return { v: this.value("super_get", [callee, self, this.superKey(e)]), self };
      }
      let o = sub(e.expression).v;
      guard(o, e.questionDotToken);
      if (ts.isElementAccessExpression(e)) {
        o = this.keepIfNeeded(o, [e.argumentExpression]);
        return { v: this.value("get_at", [o, this.expr(e.argumentExpression)]), self: o };
      }
      if (ts.isPrivateIdentifier(e.name)) return { v: this.value("get_private", [o, this.readBinding(this.binding(e.name)!)]), self: o };
      return { v: this.value("get", [o, text(e.name.text)]), self: o };
    }
    if (ts.isCallExpression(e)) {
      if (sup) return { v: this.superCall(e, sup), self: undef };
      if (isDirectEval(e)) return { v: this.directEval(e), self: undef };
      const links = this.unit.links;
      if (e.expression.kind === K.ImportKeyword) return { v: this.importCall(e), self: undef };
      if (links?.commonJs && ts.isIdentifier(e.expression) && e.expression.text === "require" && !this.binding(e.expression))
        return { v: this.value("require", [{ a: "int", v: links.asked.get((e.arguments[0] as ts.StringLiteral)?.text) ?? -1 }, text((e.arguments[0] as ts.StringLiteral)?.text ?? "undefined")]), self: undef };
      const f = sub(e.expression);
      guard(f.v, e.questionDotToken);
      const self = this.keepIfNeeded(f.self, e.arguments), v = this.keepIfNeeded(f.v, e.arguments);
      return { v: this.value("call", [v, self, this.args(e.arguments), text(e.expression.getText(this.unit.file))]), self: undef };
    }
    return { v: this.expr(e), self: undef };
  }

  private importCall(e: ts.CallExpression): Atom {
    const to = this.unit.links?.asked.get((e.arguments[0] as ts.StringLiteral | undefined)?.text ?? "");
    if (to === undefined) this.unit.refuse(e, "import() here");
    return this.value("import_module", [{ a: "int", v: to }, text((e.arguments[0] as ts.StringLiteral).text), e.arguments[1] ? this.expr(e.arguments[1]) : undef]);
  }

  private directEval(e: ts.CallExpression): Atom {
    const f = this.keepIfNeeded(this.expr(e.expression), e.arguments), args = this.args(e.arguments);
    let where: ts.Node = e;
    while (!ts.isSourceFile(where) && !ts.isPropertyDeclaration(where) && !ts.isClassStaticBlockDeclaration(where) && !(isFunctionNode(where) && !ts.isArrowFunction(where))) where = where.parent;
    // Imported variables live in other files, so the code gets their values of this moment.
    const known = new Set<string>(), imports: Binding[] = [];
    for (let s: Scope | null = this.unit.info.evals.get(e)!; s; s = s.parent) for (const b of s.bindings.values()) if (!known.has(b.name)) { known.add(b.name); if (b.target) imports.push(b); }
    let scope = this.scope;
    if (imports.length) scope = raw(this.op("scope", [scope], "scope"));
    for (const b of imports) this.run("declare_const", [scope, text(b.name), b.target!.name === null ? this.value("names_of", [{ a: "int", v: b.target!.module }]) : this.value("peek_from", [{ a: "int", v: b.target!.module }, text(b.target!.name)])]);
    return this.value("direct_eval", [scope, f, args, raw(String(!ts.isSourceFile(where))), raw(String(ts.isPropertyDeclaration(where)))]);
  }

  private args(list: readonly ts.Expression[]): Arg {
    if (list.length <= MANY && !list.some(ts.isSpreadElement)) return { a: "list", items: this.operands([...list]) };
    const name = this.names.fresh("list");
    this.emit({ s: "let", name, type: "list", v: null });
    list.forEach((x) => ts.isSpreadElement(x) ? this.run("spread_args", [raw("mut " + name), this.expr(x.expression)]) : this.run("push_arg", [raw("mut " + name), this.expr(x)]));
    return raw(name);
  }

  private deletion(e: ts.DeleteExpression): Atom {
    let x: ts.Expression = e.expression;
    while (ts.isParenthesizedExpression(x)) x = x.expression;
    if (ts.isPropertyAccessExpression(x) || ts.isElementAccessExpression(x)) {
      if (this.unit.info.supers.has(x)) { this.run("throw_reference_error", [text("Unsupported reference to 'super'")]); return undef; }
      const slot = this.slot({ a: "bool", v: true });
      const access = x;
      this.once([], false, () => {
        const stop = (v: Atom): void => this.when(this.flag("is_nullish", [v]), () => this.emit({ s: "break" }));
        let o = access.flags & ts.NodeFlags.OptionalChain ? this.link(access.expression, stop).v : this.expr(access.expression);
        if (access.questionDotToken) stop(o);
        if (ts.isElementAccessExpression(access)) o = this.keepIfNeeded(o, [access.argumentExpression]);
        const key = ts.isPropertyAccessExpression(access) ? this.value("text", [text(access.name.text)]) : this.expr(access.argumentExpression);
        this.run("delete", [o, key]);
      });
      return local(slot);
    }
    this.effect(x);
    return { a: "bool", v: true };
  }

  private taggedTemplate(e: ts.TaggedTemplateExpression): Atom {
    const f = ts.isPropertyAccessExpression(e.tag) || ts.isElementAccessExpression(e.tag) ? this.link(e.tag, null) : { v: this.expr(e.tag), self: undef };
    const spans = ts.isTemplateExpression(e.template) ? [...e.template.templateSpans] : [];
    const literals: ts.TemplateLiteralLikeNode[] = ts.isTemplateExpression(e.template) ? [e.template.head, ...spans.map((s) => s.literal)] : [e.template];
    // A wrong escape like `\\u` is allowed here; the text is then undefined.
    const wrong = literals.map((l) => (l as unknown as { templateFlags?: number }).templateFlags ? "1" : "0").join("");
    const cooked = literals.map((l) => l.text), raws = literals.map((l) => rawText(l, this.unit.file));
    const strings = this.value("template_object", [{ a: "int", v: e.template.pos + this.unit.firstId * 1_000_000 }, { a: "texts", items: cooked }, { a: "texts", items: raws }, text(wrong)]);
    return this.value("call", [f.v, f.self, { a: "list", items: [strings, ...this.operands(spans.map((s) => s.expression))] }, text(e.tag.getText(this.unit.file))]);
  }

  private arrayLiteral(e: ts.ArrayLiteralExpression): Atom {
    if (e.elements.length > MANY || e.elements.some(ts.isSpreadElement)) {
      const name = this.names.fresh("list");
      this.emit({ s: "let", name, type: "list", v: null });
      for (const x of e.elements)
        if (ts.isSpreadElement(x)) this.run("spread_args", [raw("mut " + name), this.expr(x.expression)]);
        else this.run("push_arg", [raw("mut " + name), ts.isOmittedExpression(x) ? { a: "hole" } : this.expr(x)]);
      return this.value("array", [raw(name)]);
    }
    const items: Atom[] = [];
    e.elements.forEach((x, i) => {
      if (ts.isOmittedExpression(x)) { items.push({ a: "hole" }); return; }
      const v = this.expr(x);
      items.push(this.keepIfNeeded(v, e.elements.slice(i + 1)));
    });
    return this.value("array", [{ a: "list", items }]);
  }

  private objectLiteral(e: ts.ObjectLiteralExpression): Atom {
    const o = this.value("object", []);
    for (const p of e.properties) {
      if (ts.isSpreadAssignment(p)) { this.run("spread_object", [o, this.expr(p.expression)]); continue; }
      if (ts.isShorthandPropertyAssignment(p)) { this.run("define", [o, text(p.name.text), this.expr(p.name)]); continue; }
      if (ts.isPropertyAssignment(p)) {
        const key = this.propertyKey(p.name);
        if (key.a === "text" && key.s === "__proto__") { this.run("set_literal_proto", [o, this.expr(p.initializer)]); continue; }
        if (key.a === "text") this.run("define", [o, key, this.named(p.initializer, key.s)]);
        else this.run("define_at", [o, key, this.expr(p.initializer), raw(String(isAnonymous(p.initializer)))]);
        continue;
      }
      this.member(p, o, true);
    }
    return o;
  }

  private propertyKey(n: ts.PropertyName): Arg & { a: string; s: string } {
    if (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) return { a: "text", s: n.text };
    if (ts.isNumericLiteral(n)) return { a: "text", s: String(Number(n.text)) };
    if (ts.isBigIntLiteral(n)) return { a: "text", s: String(BigInt(n.text.slice(0, -1))) };
    if (ts.isPrivateIdentifier(n)) this.unit.refuse(n, "a private name here");
    return this.value("to_key", [undef, this.expr(n.expression)]) as Arg & { a: string; s: string };
  }

  /** A method, getter or setter of an object literal or class. */
  private member(m: ts.MethodDeclaration | ts.AccessorDeclaration, home: Atom, enumerable: boolean): void {
    const kind: Kind = ts.isMethodDeclaration(m) ? "method" : ts.isGetAccessorDeclaration(m) ? "getter" : "setter";
    const key = this.propertyKey(m.name);
    const prefix = kind === "getter" ? "get " : kind === "setter" ? "set " : "";
    const f = this.makeFunction(m, key.a === "text" ? prefix + key.s : "", kind);
    this.run(key.a === "text" ? "define_member" : "define_member_at", [home, key, f, raw("." + kindName[kind]), raw(String(enumerable))]);
  }

  // ---- destructuring ----

  bindPattern(name: ts.BindingName, v: Atom, put: (id: ts.Identifier, v: Atom) => void): void {
    if (ts.isIdentifier(name)) { put(name, v); return; }
    if (ts.isObjectBindingPattern(name)) {
      this.run("require_object", [v]);
      const used: Atom[] = [];
      const hasRest = name.elements.some((x) => x.dotDotDotToken);
      for (const x of name.elements) {
        if (x.dotDotDotToken) { this.bindPattern(x.name, this.value("object_rest", [v, { a: "list", items: used }]), put); continue; }
        const key = this.propertyKey(x.propertyName ?? (x.name as ts.Identifier));
        if (hasRest) used.push(key.a === "text" ? this.value("text", [key]) : key as unknown as Atom);
        const got = this.value(key.a === "text" ? "get" : "get_at", [v, key]);
        this.bindPattern(x.name, x.initializer ? this.withDefault(got, x.initializer, nameOf(x.name)) : got, put);
      }
      return;
    }
    this.fromIterator(v, (it) => {
      for (const x of name.elements) {
        if (ts.isOmittedExpression(x)) { this.run("skip", [it]); continue; }
        const got = this.value(x.dotDotDotToken ? "take_rest" : "take", [it]);
        this.bindPattern(x.name, x.initializer ? this.withDefault(got, x.initializer, nameOf(x.name)) : got, put);
      }
    });
  }

  /** Runs `use` with an iterator over `v`, and closes it however `use` ends. */
  private fromIterator(v: Atom, use: (it: Atom) => void): void {
    const it = this.value("iterate", [v]);
    const result = this.names.fresh("result");
    // Blood variables declared inside the `try` must be visible after it.
    // A generator that is stopped by a `yield` in here closes the iterator on its way out.
    const frame: Frame = { t: "finally", labels: [], plainBreak: false, through: new Map() };
    this.frames.push(frame);
    const body = this.block(() => use(it));
    this.frames.pop();
    const lifted = this.lift(body);
    this.emit({ s: "try", result, body: frame.through.size ? [{ s: "loop", body: ends(lifted) ? lifted : [...lifted, { s: "break" }] }] : lifted });
    this.run("close_iterator", [it, raw(result)]);
    this.emit({ s: "rethrow", result });
    this.after(frame);
  }
  private lift(body: Stmt[]): Stmt[] {
    const mine = new Set([...this.unit.info.uses.values()].filter((b) => b && b.scope.fn === this.fn && b.local).map((b) => b!.local));
    return body.map((s) => {
      if (s.s !== "let" || !mine.has(s.name)) return s;
      this.emit({ s: "let", name: s.name, type: "value", v: undef });
      return { s: "set", name: s.name, v: s.v! };
    });
  }

  private assignTo(target: ts.Expression, v: Atom): void {
    while (ts.isParenthesizedExpression(target)) target = target.expression;
    if (ts.isObjectLiteralExpression(target)) {
      this.run("require_object", [v]);
      const used: Atom[] = [];
      for (const p of target.properties) {
        if (ts.isSpreadAssignment(p)) { this.placeThen(p.expression, () => this.value("object_rest", [v, { a: "list", items: used }])); continue; }
        if (ts.isShorthandPropertyAssignment(p)) {
          used.push(this.value("text", [text(p.name.text)]));
          const got = this.value("get", [v, text(p.name.text)]);
          this.place(p.name).write(p.objectAssignmentInitializer ? this.withDefault(got, p.objectAssignmentInitializer, p.name.text) : got);
        } else if (ts.isPropertyAssignment(p)) {
          const key = this.propertyKey(p.name);
          used.push(key.a === "text" ? this.value("text", [key]) : key as unknown as Atom);
          this.element(p.initializer, () => this.value(key.a === "text" ? "get" : "get_at", [v, key]));
        }
      }
      return;
    }
    if (ts.isArrayLiteralExpression(target)) {
      const elements = target.elements;
      this.fromIterator(v, (it) => {
        for (const x of elements) {
          if (ts.isOmittedExpression(x)) this.run("skip", [it]);
          else if (ts.isSpreadElement(x)) this.placeThen(x.expression, () => this.value("take_rest", [it]));
          else this.element(x, () => this.value("take", [it]));
        }
      });
      return;
    }
    this.place(target).write(v);
  }
  /** One target of a destructuring assignment, with its default if it has one. */
  private element(x: ts.Expression, got: () => Atom): void {
    if (ts.isBinaryExpression(x) && x.operatorToken.kind === K.EqualsToken) {
      const { left, right } = x;
      this.placeThen(left, () => this.withDefault(got(), right, ts.isIdentifier(left) ? left.text : undefined));
    } else this.placeThen(x, got);
  }
  private placeThen(target: ts.Expression, got: () => Atom): void {
    if (ts.isArrayLiteralExpression(target) || ts.isObjectLiteralExpression(target)) { this.assignTo(target, got()); return; }
    const place = this.place(target);
    place.write(got());
  }

  // ---- classes ----

  private classValue(n: ts.ClassLikeDeclaration, name: string): Atom {
    const { info } = this.unit, scope = info.scopes.get(n)!, saved = this.env;
    this.openScope(scope);
    const privates = new Map<string, ts.ClassElement>();
    for (const m of n.members) if (m.name && ts.isPrivateIdentifier(m.name)) privates.set(m.name.text, m);
    for (const [x, m] of privates) {
      const how = ts.isPropertyDeclaration(m) ? "Field" : ts.isMethodDeclaration(m) ? "Method" : "Accessor";
      this.init(scope.bindings.get(x)!, this.value("private_name", [text(x), raw("." + how), raw(String(isStatic(m))), text(name)]));
    }
    const heritage = n.heritageClauses?.find((h) => h.token === K.ExtendsKeyword)?.types[0];
    const parent: Atom = heritage ? this.expr(heritage.expression) : { a: "hole" };
    const own = n.members.find((m): m is ts.ConstructorDeclaration => ts.isConstructorDeclaration(m) && !!m.body);
    const kind: Kind = heritage ? "derived" : "base";
    const fn = this.unit.reserve(bloodName(name || "anonymous_class"), name, own ? arity(own.parameters) : 0, kind);
    fn.body = own ? lowerFunction(this.unit, own, kind) : defaultConstructor(this.unit, scope, kind);
    const c = this.value("class", [{ a: "int", v: fn.id }, text(name), { a: "int", v: fn.arity }, this.scope, parent, text(heritage?.expression.getText(this.unit.file) ?? "")]);
    const proto = this.value("class_prototype", [c]);

    n.members.forEach((m, i) => {
      const home = isStatic(m) ? c : proto;
      if (ts.isMethodDeclaration(m) || ts.isGetAccessorDeclaration(m) || ts.isSetAccessorDeclaration(m)) {
        if (!ts.isPrivateIdentifier(m.name)) return this.member(m, home, false);
        const how: Kind = ts.isMethodDeclaration(m) ? "method" : ts.isGetAccessorDeclaration(m) ? "getter" : "setter";
        const f = this.makeFunction(m, (how === "getter" ? "get " : how === "setter" ? "set " : "") + m.name.text, how);
        this.run("private_member", [this.readBinding(this.binding(m.name)!), home, f, raw("." + kindName[how])]);
      } else if (ts.isPropertyDeclaration(m) && ts.isComputedPropertyName(m.name))
        this.init(scope.bindings.get(fieldKey(i))!, this.value("to_key", [undef, this.expr(m.name.expression)]));
    });
    if (n.name) this.init(scope.bindings.get(n.name.text)!, c);
    const { fields, statics } = info.parts.get(n)!;
    if (fields) this.run("class_fields", [c, this.setup(n, fields, scope, false)]);
    if (statics) this.run("class_statics", [c, this.setup(n, statics, scope, true)]);
    this.env = saved;
    return c;
  }

  /** The function that gives an instance its fields, or the class its static ones. */
  private setup(n: ts.ClassLikeDeclaration, scope: FnScope, outer: Scope, forClass: boolean): Atom {
    const jsName = forClass ? "<static_initializer>" : "<instance_members_initializer>";
    const fn = this.unit.reserve(forClass ? "statics" : "fields", jsName, 0, "fields");
    const fl = new FnLower(this.unit, scope, "fields"), self = local("call.receiver");
    fl.openScope(scope, hiddenValues(this.unit, scope));
    const done = new Set<string>();
    for (const m of n.members)
      if (m.name && ts.isPrivateIdentifier(m.name) && isStatic(m) === forClass && !ts.isPropertyDeclaration(m) && !done.has(m.name.text)) {
        done.add(m.name.text);
        fl.run("private_add", [self, fl.readBinding(outer.bindings.get(m.name.text)!), undef]);
      }
    n.members.forEach((m, i) => {
      if (isStatic(m) !== forClass) return;
      if (ts.isClassStaticBlockDeclaration(m)) {
        fl.out.push(...fl.block(() => { fl.openScope(this.unit.info.scopes.get(m)!); fl.statements(m.body.statements); }));
        return;
      }
      if (!ts.isPropertyDeclaration(m)) return;
      const value = (name: string): Atom => m.initializer ? fl.named(m.initializer, name) : undef;
      if (ts.isPrivateIdentifier(m.name)) {
        const v = value(m.name.text);
        fl.run("private_add", [self, fl.readBinding(outer.bindings.get(m.name.text)!), v]);
      } else if (ts.isComputedPropertyName(m.name)) {
        const v = m.initializer ? fl.expr(m.initializer) : undef;
        fl.run("define_at", [self, fl.readBinding(outer.bindings.get(fieldKey(i))!), v, raw(String(!!m.initializer && isAnonymous(m.initializer)))]);
      } else {
        const key = fl.propertyKey(m.name);
        fl.run("define", [self, key, value(key.s)]);
      }
    });
    fn.body = fl.finish();
    return this.value("function", [{ a: "int", v: fn.id }, text(jsName), { a: "int", v: 0 }, this.scope, raw(".Method")]);
  }

  private superCall(e: ts.CallExpression, sup: Super): Atom {
    const callee = this.readBinding(sup.callee);
    const parent = this.value("super_constructor", [callee]);
    const args = this.args(e.arguments);
    const v = this.value("super_construct", [parent, callee, args, this.readBinding(sup.target)]);
    const inEngine = this.lives(sup.self) === "engine";
    this.run("check_first_super", [inEngine ? this.value("load", [this.scope, text(hidden.this)]) : local(sup.self.local)]);
    if (inEngine) this.run("store", [this.scope, text(hidden.this), v]); else this.set(sup.self.local, v);
    this.run("init_fields", [callee, v]);
    return v;
  }
}

export const flavorName: Record<Flavor, string> = { plain: "Plain", generator: "Generator", async: "Async", asyncGenerator: "AsyncGenerator" };
const kindName: Record<Kind, string> = { plain: "Plain", arrow: "Arrow", method: "Method", getter: "Getter", setter: "Setter", base: "Base", derived: "Derived", fields: "Method" };

/** What a class without a constructor does when it is constructed. */
function defaultConstructor(unit: UnitLower, scope: Scope, kind: Kind): Stmt[] {
  if (kind === "base") return [];
  const fl = new FnLower(unit, new FnScope(scope, scope.node), kind);
  return fl.passToParent();
}

/** Longer lists are filled one by one, because Blood allows about 500 variables in one function. */
const MANY = 100;

/** Variables that throw when they are used before they have a value. */
function isLate(b: Binding): boolean { return b.kind === "let" || b.kind === "const" || b.kind === "class" || (b.kind === "param" && b.early); }

function hiddenValues(unit: UnitLower, scope: FnScope): Map<string, Atom> {
  const given = new Map<string, Atom>();
  if (!scope.isArrow) for (const [name, atom] of [[hidden.this, "call.receiver"], [hidden.target, "call.target"], [hidden.callee, "call.callee"]] as const)
    if (used(unit, scope, name)) given.set(name, local(atom));
  return given;
}

function lowerFunction(unit: UnitLower, n: FunctionNode, kind: Kind): Stmt[] {
  const scope = unit.info.scopes.get(n) as FnScope;
  const fl = new FnLower(unit, scope, kind);
  const given = hiddenValues(unit, scope);
  if (!scope.isArrow && used(unit, scope, hidden.args)) given.set(hidden.args, fl.argumentsObject());
  fl.openScope(scope, given);
  fl.parameters(n);
  if (scope.flavor === "generator" || scope.flavor === "asyncGenerator") fl.start();
  if (n.body && ts.isBlock(n.body)) {
    const body = unit.info.scopes.get(n.body);
    if (body && body !== scope) fl.openScope(body);
    fl.statements(n.body.statements);
    fl.endOfConstructor();
  } else if (n.body) fl.returnValue(n.body as ts.Expression);
  return fl.finish();
}

function used(unit: UnitLower, scope: FnScope, name: string): boolean {
  const b = scope.bindings.get(name);
  if (!b) return false;
  if (b.captured) return true;
  for (const u of unit.info.uses.values()) if (u === b) return true;
  for (const s of unit.info.supers.values()) if (s.self === b || s.callee === b || s.target === b) return true;
  return false;
}

function arity(params: ts.NodeArray<ts.ParameterDeclaration>): number {
  const stop = params.findIndex((p) => p.initializer || p.dotDotDotToken);
  return stop < 0 ? params.length : stop;
}
const nameOf = (n: ts.BindingName): string | undefined => ts.isIdentifier(n) ? n.text : undefined;
const isAnonymous = (e: ts.Expression): boolean => {
  while (ts.isParenthesizedExpression(e)) e = e.expression;
  return ts.isArrowFunction(e) || (ts.isFunctionExpression(e) || ts.isClassExpression(e)) && !e.name;
};
function bare(e: ts.Expression): ts.Expression { while (ts.isParenthesizedExpression(e)) e = e.expression; return e; }
const hasChain = (e: ts.Expression): boolean => !!(bare(e).flags & ts.NodeFlags.OptionalChain);
function isTarget(n: ts.Node): boolean {
  let p = n.parent, c = n;
  while (ts.isParenthesizedExpression(p) || ts.isArrayLiteralExpression(p) || ts.isObjectLiteralExpression(p) || ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p) || ts.isSpreadElement(p) || ts.isSpreadAssignment(p)) { c = p; p = p.parent; }
  if (ts.isBinaryExpression(p)) return p.left === c && p.operatorToken.kind >= K.FirstAssignment && p.operatorToken.kind <= K.LastAssignment;
  if (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) return p.operator === K.PlusPlusToken || p.operator === K.MinusMinusToken;
  return (ts.isForInStatement(p) || ts.isForOfStatement(p)) && p.initializer === c;
}
function rawText(l: ts.TemplateLiteralLikeNode, file: ts.SourceFile): string {
  const t = l.getText(file);
  const end = ts.isTemplateHead(l) || ts.isTemplateMiddle(l) ? 2 : 1;
  return t.slice(1, t.length - end).replace(/\r\n?/g, "\n");
}
