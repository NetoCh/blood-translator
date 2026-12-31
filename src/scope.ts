// Works out which variable every name means, and which variables outlive or leave their function.
import ts from "typescript";
import type { Flavor } from "./ir.js";
import { Refused } from "./load.js";
import { DEFAULT, type Links, type Target } from "./modules.js";

export type BindingKind = "var" | "param" | "function" | "let" | "const" | "class" | "catch" | "self" | "hidden" | "private" | "import";

export interface Binding {
  name: string;
  kind: BindingKind;
  scope: Scope;
  /** Used by a function created inside this one, so it lives in an engine scope. */
  captured: boolean;
  /** May be read before its declaration has run. */
  early: boolean;
  /** Position where the declaration has finished; earlier uses are early. */
  readyAt: number;
  clause: ts.Node | null; // the `case` a declaration sits in
  local: string; // name of the Blood variable, once chosen
  seen: boolean; // code in a direct `eval(...)` can use it
  target?: Target; // for an import: the variable it means
}

export class Scope {
  bindings = new Map<string, Binding>();
  constructor(readonly parent: Scope | null, readonly owner: FnScope | null, readonly node: ts.Node) {}
  get fn(): FnScope { return this.owner ?? (this as unknown as FnScope); }
  declare(name: string, kind: BindingKind, readyAt = -1, clause: ts.Node | null = null): Binding {
    const old = this.bindings.get(name);
    if (old) { if (kind === "function") old.kind = old.kind === "param" ? "param" : kind; return old; }
    const b: Binding = { name, kind, scope: this, captured: false, early: false, readyAt, clause, local: "", seen: false };
    this.bindings.set(name, b);
    return b;
  }
  get hasCaptured(): boolean { return [...this.bindings.values()].some((b) => b.captured); }
}

/** The scope of a function's parameters and body, or of the whole file. */
export class FnScope extends Scope {
  isArrow = false;
  flavor: Flavor = "plain";
  constructor(parent: Scope | null, node: ts.Node) { super(parent, null, node); }
}

export interface Analysis {
  module: FnScope;
  scopes: Map<ts.Node, Scope>;
  uses: Map<ts.Node, Binding | null>; // null: not declared in the file, so a global
  supers: Map<ts.Node, Super>; // what each `super(...)`, `super.x` and `super[x]` refers to
  parts: Map<ts.Node, ClassParts>;
  evals: Map<ts.Node, Scope>; // where each direct `eval(...)` stands
}

/** `eval(...)` by that name: its code uses the variables around it. */
export function isDirectEval(n: ts.Node): boolean {
  if (!ts.isCallExpression(n) || n.questionDotToken) return false;
  let f: ts.Expression = n.expression;
  while (ts.isParenthesizedExpression(f)) f = f.expression;
  return ts.isIdentifier(f) && f.text === "eval";
}

/** The functions a class runs to set up its instances and itself. */
export interface ClassParts { fields: FnScope | null; statics: FnScope | null }

export interface Super { self: Binding; callee: Binding; target: Binding }

export const hidden = { this: "this", target: "new.target", args: "arguments", callee: "%callee" } as const;

export type FunctionNode =
  | ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction | ts.MethodDeclaration
  | ts.ConstructorDeclaration | ts.GetAccessorDeclaration | ts.SetAccessorDeclaration;

export function isFunctionNode(n: ts.Node): n is FunctionNode {
  return ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n)
    || ts.isConstructorDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n);
}

export function boundNames(name: ts.BindingName, out: ts.Identifier[] = []): ts.Identifier[] {
  if (ts.isIdentifier(name)) out.push(name);
  else for (const e of name.elements) if (ts.isBindingElement(e)) boundNames(e.name, out);
  return out;
}

export function analyse(file: ts.SourceFile, links: Links | null = null): Analysis {
  const scopes = new Map<ts.Node, Scope>();
  const uses = new Map<ts.Node, Binding | null>();
  const supers = new Map<ts.Node, Super>();
  const parts = new Map<ts.Node, ClassParts>();
  const evals = new Map<ts.Node, Scope>();
  const module = new FnScope(null, file);
  scopes.set(file, module);
  for (const name of Object.values(hidden)) module.declare(name, "hidden");
  if (links) for (const [name, target] of links.imports) module.declare(name, "import").target = target;
  hoist(file.statements, module, module);
  file.statements.forEach((s) => visit(s, module));
  for (const [name, t] of links?.exports ?? [])
    if (t.module === links!.index && t.name !== null && !/^[*%]/.test(t.name) && !module.bindings.has(t.name)) throw new Refused(`${links!.file}: "${name}" is exported, but ${t.name} is not declared`);
  if (links?.commonJs) module.bindings.get("module")!.captured = true;
  // Other files reach exported variables, and call functions before this file has run.
  if (links) for (const b of module.bindings.values())
    if (b.kind === "function" || links.exports.some(([, t]) => t.module === links.index && t.name === b.name)) b.captured = true;
  moveCrowds();
  return { module, scopes, uses, supers, parts, evals };

  /** Blood allows about 500 variables in one function. A function with more than 200 keeps them in engine scopes. */
  function moveCrowds(): void {
    const crowds = new Map<FnScope, Binding[]>();
    for (const s of new Set(scopes.values())) for (const b of s.bindings.values()) {
      if (b.captured || b.kind === "hidden" || b.kind === "private" || b.kind === "import") continue;
      crowds.set(s.fn, [...(crowds.get(s.fn) ?? []), b]);
    }
    for (const list of crowds.values()) if (list.length > 200) for (const b of list) b.captured = true;
  }

  /** Code in a direct `eval` can use every variable around it, so all of them live in engine scopes, where the engine finds them by name. */
  function showAll(n: ts.Node, from: Scope): void {
    evals.set(n, from);
    for (let s: Scope | null = from; s; s = s.parent) for (const b of s.bindings.values()) {
      if (b.kind === "private" || b.kind === "import") continue;
      b.captured = b.seen = true;
      if (b.kind === "let" || b.kind === "const" || b.kind === "class" || (b.kind === "param" && n.getStart(file) < b.readyAt)) b.early = true;
    }
  }

  /** True where a name is declared, not used. */
  function names(node: ts.Node): boolean { return (ts.isParameter(node.parent) || ts.isBindingElement(node.parent)) && node.parent.name === node; }

  function use(node: ts.Node, name: string, from: Scope): void {
    for (let s: Scope | null = from; s; s = s.parent) {
      const b = s.bindings.get(name);
      if (!b) continue;
      // A default value may use a parameter that has no value yet.
      if (b.kind === "param" && node.getStart(file) < b.readyAt && !names(node)) b.early = true;
      if (b.scope.fn !== from.fn) b.captured = true;
      else if (b.kind === "param") { /* done */ }
      else if (b.readyAt >= 0 && (node.getStart(file) < b.readyAt || (b.clause && !inside(node, b.clause)))) b.early = true;
      uses.set(node, b);
      return;
    }
    uses.set(node, null);
  }

  /** The nearest function that has its own `this`. */
  function useHidden(node: ts.Node, name: string, from: Scope): void {
    uses.set(node, hiddenOf(from, name));
  }

  /** Declares what a list of statements declares: let, const, class and functions here, `var` in the function. */
  function hoist(list: readonly ts.Statement[], scope: Scope, fn: Scope, clause: ts.Node | null = null): void {
    for (const s of list) {
      if (ts.isFunctionDeclaration(s)) scope.declare(s.name?.text ?? DEFAULT, "function");
      else if (ts.isClassDeclaration(s)) scope.declare(s.name?.text ?? DEFAULT, "class", s.end, clause);
      else if (ts.isExportAssignment(s)) scope.declare(DEFAULT, "const", s.end, clause);
      else if (ts.isVariableStatement(s)) hoistList(s.declarationList, scope, clause);
      hoistVars(s, fn);
    }
  }
  function hoistList(list: ts.VariableDeclarationList, scope: Scope, clause: ts.Node | null, readyAt?: number): void {
    if (!(list.flags & ts.NodeFlags.BlockScoped)) return;
    const kind = list.flags & ts.NodeFlags.Const ? "const" : "let";
    for (const d of list.declarations) for (const id of boundNames(d.name)) scope.declare(id.text, kind, readyAt ?? d.end, clause);
  }
  function hoistVars(n: ts.Node, fn: Scope): void {
    if (isFunctionNode(n) || ts.isClassLike(n) || ts.isExpression(n)) return;
    if (ts.isVariableDeclarationList(n) && !(n.flags & ts.NodeFlags.BlockScoped))
      for (const d of n.declarations) for (const id of boundNames(d.name)) fn.declare(id.text, "var");
    ts.forEachChild(n, (c) => hoistVars(c, fn));
  }

  function open(node: ts.Node, parent: Scope): Scope {
    const s = new Scope(parent, parent.fn, node);
    scopes.set(node, s);
    return s;
  }

  function visitFunction(n: FunctionNode, parent: Scope): void {
    let outer = parent;
    if (ts.isFunctionExpression(n) && n.name) {
      outer = open(n.name, parent);
      outer.declare(n.name.text, "self");
    }
    const fn = new FnScope(outer, n);
    scopes.set(n, fn);
    fn.isArrow = ts.isArrowFunction(n);
    const isAsync = !!(ts.getCombinedModifierFlags(n) & ts.ModifierFlags.Async), stops = !!(n as ts.FunctionExpression).asteriskToken;
    fn.flavor = stops ? (isAsync ? "asyncGenerator" : "generator") : isAsync ? "async" : "plain";
    if (!fn.isArrow) for (const name of Object.values(hidden)) fn.declare(name, "hidden");
    for (const p of n.parameters) for (const id of boundNames(p.name)) fn.declare(id.text, "param", p.end);
    for (const p of n.parameters) {
      visitBinding(p.name, fn);
      if (p.initializer) visit(p.initializer, fn);
    }
    if (!n.body) return;
    if (!ts.isBlock(n.body)) { visit(n.body, fn); return; }
    // With default values that contain functions, the body's variables are separate from the parameters.
    const simple = n.parameters.every((p) => ts.isIdentifier(p.name) && !p.initializer);
    const body = simple ? fn : open(n.body, fn);
    hoist(n.body.statements, body, body);
    n.body.statements.forEach((s) => visit(s, body));
  }

  function visitBinding(name: ts.BindingName, scope: Scope): void {
    if (ts.isIdentifier(name)) { use(name, name.text, scope); return; }
    for (const e of name.elements) {
      if (!ts.isBindingElement(e)) continue;
      if (e.propertyName && ts.isComputedPropertyName(e.propertyName)) visit(e.propertyName.expression, scope);
      visitBinding(e.name, scope);
      if (e.initializer) visit(e.initializer, scope);
    }
  }

  function visitClass(n: ts.ClassLikeDeclaration, parent: Scope): void {
    if (n.name && ts.isClassDeclaration(n)) use(n.name, n.name.text, parent);
    const scope = open(n, parent);
    if (n.name) scope.declare(n.name.text, "const", n.members.end);
    for (const m of n.members) if (m.name && ts.isPrivateIdentifier(m.name)) scope.declare(m.name.text, "private");
    n.heritageClauses?.forEach((h) => h.types.forEach((t) => visit(t.expression, scope)));
    const mine: ClassParts = { fields: null, statics: null };
    parts.set(n, mine);
    const part = (m: ts.Node): FnScope => {
      const which = isStatic(m) ? "statics" : "fields";
      if (mine[which]) return mine[which];
      const fn = new FnScope(scope, m);
      for (const name of Object.values(hidden)) fn.declare(name, "hidden");
      return mine[which] = fn;
    };
    for (const [i, m] of n.members.entries()) {
      if (m.name && ts.isComputedPropertyName(m.name)) {
        visit(m.name.expression, scope);
        // A field's computed name is worked out once, with the class, and used by every instance.
        if (ts.isPropertyDeclaration(m)) scope.declare(fieldKey(i), "var").captured = true;
      }
      // The function that sets up the instances, or the class, uses the name.
      if (m.name && ts.isPrivateIdentifier(m.name)) use(m.name, m.name.text, part(m));
      if (isFunctionNode(m)) visitFunction(m, scope);
      else if (ts.isPropertyDeclaration(m)) { const fn = part(m); if (m.initializer) visit(m.initializer, fn); }
      else if (ts.isClassStaticBlockDeclaration(m)) {
        const s = open(m, part(m));
        hoist(m.body.statements, s, s);
        m.body.statements.forEach((x) => visit(x, s));
      }
    }
  }

  function visit(n: ts.Node, scope: Scope): void {
    // `await` outside every function makes the whole file wait.
    if ((ts.isAwaitExpression(n) || (ts.isForOfStatement(n) && n.awaitModifier)) && scope.fn === module) module.flavor = "async";
    if (isFunctionNode(n)) {
      if (ts.isFunctionDeclaration(n) && n.name) use(n.name, n.name.text, scope);
      if (n.name && ts.isComputedPropertyName(n.name)) visit(n.name.expression, scope);
      return visitFunction(n, scope);
    }
    if (ts.isClassLike(n)) return visitClass(n, scope);
    if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return;
    if (ts.isIdentifier(n)) { if (isReference(n)) n.text === "arguments" ? useHidden(n, hidden.args, scope) : use(n, n.text, scope); return; }
    if (ts.isPrivateIdentifier(n)) return use(n, n.text, scope);
    if (n.kind === ts.SyntaxKind.ThisKeyword) return useHidden(n, hidden.this, scope);
    if (ts.isMetaProperty(n)) { if (n.keywordToken === ts.SyntaxKind.NewKeyword) useHidden(n, hidden.target, scope); return; }
    if ((ts.isCallExpression(n) || ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) && n.expression.kind === ts.SyntaxKind.SuperKeyword) {
      supers.set(n, { self: hiddenOf(scope, hidden.this), callee: hiddenOf(scope, hidden.callee), target: hiddenOf(scope, hidden.target) });
      if (ts.isCallExpression(n)) n.arguments.forEach((a) => visit(a, scope));
      if (ts.isElementAccessExpression(n)) visit(n.argumentExpression, scope);
      return;
    }
    if (isDirectEval(n)) showAll(n, scope);
    if (ts.isVariableDeclaration(n)) { visitBinding(n.name, scope); if (n.initializer) visit(n.initializer, scope); return; }
    if (ts.isBlock(n)) { const s = open(n, scope); hoist(n.statements, s, scope.fn); n.statements.forEach((c) => visit(c, s)); return; }
    if (ts.isForStatement(n) || ts.isForInStatement(n) || ts.isForOfStatement(n)) {
      const s = open(n, scope);
      if (n.initializer && ts.isVariableDeclarationList(n.initializer))
        hoistList(n.initializer, s, null, ts.isForStatement(n) ? undefined : n.expression.end);
      ts.forEachChild(n, (c) => visit(c, s));
      return;
    }
    if (ts.isCatchClause(n)) {
      const s = open(n, scope);
      if (n.variableDeclaration) {
        for (const id of boundNames(n.variableDeclaration.name)) s.declare(id.text, "catch");
        visitBinding(n.variableDeclaration.name, s);
      }
      visit(n.block, s);
      return;
    }
    if (ts.isCaseBlock(n)) {
      const s = open(n, scope);
      for (const c of n.clauses) hoist(c.statements, s, scope.fn, c);
      ts.forEachChild(n, (c) => visit(c, s));
      return;
    }
    ts.forEachChild(n, (c) => visit(c, scope));
  }

  function hiddenOf(from: Scope, name: string): Binding {
    let fn = from.fn;
    while (fn.isArrow) fn = fn.parent!.fn;
    const b = fn.bindings.get(name)!;
    if (fn !== from.fn) b.captured = true;
    return b;
  }

  function inside(n: ts.Node, box: ts.Node): boolean { return n.pos >= box.pos && n.end <= box.end; }
}

export const fieldKey = (i: number): string => `%key${i}`;
export const isStatic = (m: ts.Node): boolean => ts.isClassStaticBlockDeclaration(m) || !!(ts.getCombinedModifierFlags(m as ts.Declaration) & ts.ModifierFlags.Static);

/** False for names that are labels or property names rather than variables. */
function isReference(n: ts.Identifier): boolean {
  const p = n.parent;
  if (ts.isPropertyAccessExpression(p)) return p.expression === n;
  if (ts.isPropertyAssignment(p)) return p.initializer === n;
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p) || ts.isMetaProperty(p)) return false;
  if (ts.isBindingElement(p)) return p.propertyName !== n;
  return true;
}
