// Finds every file a program needs, and works out which variable of which file each import means.
import ts from "typescript";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { Refused, open, parsed, type Loaded, type Opened } from "./load.js";
import { isCommonJs, resolve } from "./resolve.js";

/** A variable of a module, or a module's namespace object (`name` is null). */
export interface Target { module: number; name: string | null }

export interface Links {
  index: number;
  file: string;
  imports: Map<string, Target>; // by local name
  exports: [string, Target][];
  /** Specifiers of `import("x")` and `require("x")`. -1: the package isn't installed, so it fails when it runs, as in Node. */
  asked: Map<string, number>;
  commonJs: string[] | null; // for CommonJS files: the names other files can import
}
export interface Module { file: string; loaded: Loaded; links: Links | null; order: number[] }

interface Raw {
  file: string; loaded: Loaded; needs: number[]; asked: Map<string, number>; commonJs: string[] | null;
  imports: Map<string, { from: number; name: string | null }>;
  own: Map<string, string>; // exported name to variable
  passed: Map<string, { from: number; name: string | null }>; // export { a } from
  all: number[]; // export * from
  linked: boolean;
  vague: boolean; // stands for something that could not be read, so any name may be imported from it
}

export const DEFAULT = "*default*", EXPORTS = "%exports";

/**
 * `given` may supply the JavaScript text of a file, which is then translated as it stands.
 * With `problems`, everything that stops the translation is added to it instead of thrown, and the modules are only good for finding more of it.
 */
export function gather(entries: string[], given: (file: string) => string | null = () => null, problems: string[] | null = null): { modules: Module[] } {
  let opened: Opened | null = null; // reading and checking types takes a while, and text that was given doesn't need it
  const program = (): Opened => opened ??= open(entries.filter((e) => given(e) === null));
  const raws: Raw[] = [], index = new Map<string, number>();
  const wrong: string[] = []; // everything that stops the translation, so that it can be reported at once
  let nowhere = -1; // the stand-in for whatever could not be followed

  function add(file: string): number {
    const known = index.get(file);
    if (known !== undefined) return known;
    const at = raws.length;
    index.set(file, at);
    const ready = given(file), commonJs = ready === null && isCommonJs(file);
    const load = (): Loaded => ready !== null ? parsed(file, ready) : file.endsWith(".json") ? parsed(file, `export default JSON.parse(${JSON.stringify(json(file)).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")});`)
      : commonJs ? parsed(file, before(file) + readFileSync(file, "utf8").replace(/^#!.*/, "") + after(file), before(file).length) : program().load(file);
    let loaded: Loaded, vague = false;
    try {
      if (file.endsWith(".node")) throw new Refused(`${file}: Compiled code (C, C++ or Rust) can't be translated`);
      loaded = load();
    }
    catch (e) {
      if (!(e instanceof Refused)) throw e;
      wrong.push(e.message);
      loaded = parsed(file, "");
      vague = true;
    }
    const raw = blank(file, loaded, vague);
    if (commonJs) raw.commonJs = offered(loaded.js);
    raws.push(raw);
    read(raw);
    return at;
  }

  const blank = (file: string, loaded: Loaded, vague: boolean): Raw => ({ file, loaded, needs: [], asked: new Map(), commonJs: null, imports: new Map(), own: new Map(), passed: new Map(), all: [], linked: vague, vague });
  function later(message: string): number {
    wrong.push(message);
    if (nowhere < 0) nowhere = raws.push(blank("", parsed("", ""), true)) - 1;
    return nowhere;
  }
  function find(raw: Raw, spec: ts.Expression, require: boolean): number {
    if (!ts.isStringLiteralLike(spec)) return later(`${raw.loaded.where(spec)}: blood-translator cannot translate ${require ? "require" : "import"} of a name that is only known when the program runs yet`);
    const got = resolve(spec.text, raw.file, require, given(raw.file) === null ? program().alias(raw.file) : () => null);
    if (got && "builtin" in got) return later(`${raw.loaded.where(spec)}: blood-translator cannot translate Node's "${got.builtin}" module yet`);
    return got ? add(got.file) : -1;
  }
  function must(raw: Raw, spec: ts.Expression): number {
    const at = find(raw, spec, false);
    if (at < 0) return later(`${raw.loaded.where(spec)}: cannot find ${spec.getText(raw.loaded.js)}`);
    if (!raw.needs.includes(at)) raw.needs.push(at);
    return at;
  }

  function read(raw: Raw): void {
    const js = raw.loaded.js, given = new Set<string>();
    let twice: string | null = null;
    const gives = (name: string): string => { if (given.has(name)) twice ??= name; given.add(name); return name; };
    for (const s of js.statements) {
      // Other kinds of imports would silently behave like ordinary ones.
      if (ts.isImportDeclaration(s) && s.importClause?.phaseModifier === ts.SyntaxKind.DeferKeyword) later(`${raw.loaded.where(s)}: blood-translator cannot translate \`import defer\` yet`);
      let lost = -1;
      if (ts.isImportDeclaration(s) || ts.isExportDeclaration(s)) for (const a of s.attributes?.elements ?? []) {
        const type = ts.isStringLiteralLike(a.value) ? a.value.text : "", spec = s.moduleSpecifier && ts.isStringLiteralLike(s.moduleSpecifier) ? s.moduleSpecifier.text : "";
        if (a.name.text !== "type" || type !== "json" || !spec.endsWith(".json")) lost = later(`${raw.loaded.where(s)}: blood-translator cannot translate ${a.getText(js)} for ${JSON.stringify(spec)} yet`);
      }
      if (ts.isImportDeclaration(s)) {
        raw.linked = true;
        const from = lost >= 0 ? lost : must(raw, s.moduleSpecifier), c = s.importClause;
        if (c?.name) raw.imports.set(c.name.text, { from, name: "default" });
        if (c?.namedBindings && ts.isNamespaceImport(c.namedBindings)) raw.imports.set(c.namedBindings.name.text, { from, name: null });
        else if (c?.namedBindings && ts.isNamedImports(c.namedBindings)) for (const e of c.namedBindings.elements) raw.imports.set(e.name.text, { from, name: (e.propertyName ?? e.name).text });
      } else if (ts.isExportDeclaration(s)) {
        const names = s.exportClause && ts.isNamedExports(s.exportClause) ? s.exportClause.elements : [];
        if (!s.moduleSpecifier && !names.length) continue; // `export {}` only marks a file as a module
        raw.linked = true;
        for (const e of names) for (const n of [e.name, e.propertyName]) if (n && ts.isStringLiteral(n) && (/[\uD800-\uDFFF]/u.test(n.text) || n === (e.propertyName ?? e.name) && !s.moduleSpecifier))
          later(`${raw.file}: ${n.getText(js)} cannot be exported`);
        if (!s.moduleSpecifier) { for (const e of names) raw.own.set(gives(e.name.text), (e.propertyName ?? e.name).text); continue; }
        const from = lost >= 0 ? lost : must(raw, s.moduleSpecifier);
        if (!s.exportClause) raw.all.push(from);
        else if (ts.isNamespaceExport(s.exportClause)) raw.passed.set(gives(s.exportClause.name.text), { from, name: null });
        else for (const e of names) raw.passed.set(gives(e.name.text), { from, name: (e.propertyName ?? e.name).text });
      } else if (ts.isExportAssignment(s)) { raw.linked = true; raw.own.set(gives("default"), DEFAULT); }
      else if (ts.canHaveModifiers(s) && s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
        raw.linked = true;
        const isDefault = s.modifiers.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
        const names = ts.isVariableStatement(s) ? s.declarationList.declarations.flatMap((d) => bound(d.name)) : [(s as ts.FunctionDeclaration).name?.text ?? DEFAULT];
        for (const n of names) raw.own.set(gives(isDefault ? "default" : n), n);
      }
    }
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n)) {
        const dynamic = n.expression.kind === ts.SyntaxKind.ImportKeyword, required = !!raw.commonJs && ts.isIdentifier(n.expression) && n.expression.text === "require";
        if ((dynamic || required) && n.arguments.length) {
          const at = find(raw, n.arguments[0], required), name = (n.arguments[0] as { text?: string }).text ?? "";
          if (at < 0 || at !== nowhere || !raw.asked.has(name)) raw.asked.set(name, at);
        }
      }
      if (ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.ImportKeyword) raw.linked = true;
      ts.forEachChild(n, visit);
    };
    visit(js);
    if (raw.asked.size || raw.commonJs) raw.linked = true;
    if (twice !== null) later(`${raw.file}: duplicate export of "${twice}"`);
  }

  for (const e of entries) add(e);
  // A file that others import needs its variables where they can reach them.
  for (const r of raws) for (const n of [...r.needs, ...[...r.asked.values()].filter((x) => x >= 0)]) raws[n].linked = true;

  /** The variable behind an exported name. Null when there is none, or two different ones through `export *`. */
  function lookup(module: number, name: string, seen: Set<string> = new Set()): Target | null {
    const key = `${module}:${name}`, r = raws[module];
    if (seen.has(key)) return null;
    seen.add(key);
    if (r.vague) return { module, name: null };
    if (r.commonJs) return name === "default" ? { module, name: EXPORTS } : r.commonJs.includes(name) ? { module, name: `%cjs:${name}` } : null;
    const own = r.own.get(name);
    if (own !== undefined) { const i = r.imports.get(own); return i ? i.name === null ? { module: i.from, name: null } : lookup(i.from, i.name, seen) : { module, name: own }; }
    const passed = r.passed.get(name);
    if (passed) return passed.name === null ? { module: passed.from, name: null } : lookup(passed.from, passed.name, seen);
    if (name === "default") return null;
    let hit: Target | null = null, vague: Target | null = null;
    for (const from of r.all) {
      const t = lookup(from, name, seen);
      if (t && raws[t.module].vague) { vague = t; continue; }
      if (t && hit && (t.module !== hit.module || t.name !== hit.name)) return null;
      hit ??= t;
    }
    return hit ?? vague;
  }
  function names(module: number, seen = new Set<number>()): Set<string> {
    const r = raws[module], out = new Set<string>(r.commonJs ? ["default", ...r.commonJs] : [...r.own.keys(), ...r.passed.keys()]);
    if (seen.has(module)) return out;
    seen.add(module);
    for (const from of r.all) for (const n of names(from, seen)) if (n !== "default") out.add(n);
    return out;
  }
  function order(module: number, seen: Set<number>): number[] {
    if (seen.has(module)) return [];
    seen.add(module);
    return [...raws[module].needs.flatMap((n) => order(n, seen)), module];
  }

  const modules = raws.map((r, i): Module => {
    if (!r.linked) return { file: r.file, loaded: r.loaded, links: null, order: [i] };
    const imports = new Map<string, Target>();
    for (const [local, { from, name }] of r.imports) {
      const t = name === null ? { module: from, name: null } : lookup(from, name);
      if (t) imports.set(local, t);
      else imports.set(local, { module: later(`${r.file}: ${raws[from].file} has no export named "${name}"`), name: null });
    }
    const exports: [string, Target][] = [];
    // The order JavaScript lists a module's names in: by UTF-16 code units.
    for (const n of [...names(i)].sort((a, b) => a < b ? -1 : a > b ? 1 : 0)) {
      const t = lookup(i, n), from = r.passed.get(n);
      if (t) exports.push([n, t]);
      else if (from || r.own.has(n)) later(`${r.file}: ${from ? raws[from.from].file : r.file} has no export named "${from?.name ?? n}"`);
    }
    return { file: r.file, loaded: r.loaded, links: { index: i, file: r.file, imports, exports, asked: r.asked, commonJs: r.commonJs }, order: order(i, new Set()) };
  });
  problems?.push(...wrong);
  if (!problems && wrong.length) throw new Refused(wrong.join("\n"));
  return { modules: modules.filter((_, i) => i !== nowhere) };
}

function json(file: string): string {
  const text = readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  try { JSON.parse(text); } catch (e) { throw new Refused(`${file}: ${(e as Error).message}`); }
  return text;
}
function bound(n: ts.BindingName): string[] { return ts.isIdentifier(n) ? [n.text] : n.elements.flatMap((e) => ts.isBindingElement(e) ? bound(e.name) : []); }

/** A CommonJS file runs inside a function that gets `exports`, `module` and the file's name. */
const before = (file: string): string => `export const module = { id: ${JSON.stringify(file)}, exports: {}, filename: ${JSON.stringify(file)}, loaded: false, children: [], paths: [] }; (function (exports, module, __filename, __dirname) { `;
const after = (file: string): string => `\n}).call(module.exports, module.exports, module, ${JSON.stringify(file)}, ${JSON.stringify(dirname(file))}); module.loaded = true;`;

/** The names a CommonJS file gives, as far as its text shows them. Node looks for the same patterns. */
function offered(js: ts.SourceFile): string[] {
  const out = new Set<string>();
  const isExports = (n: ts.Node): boolean => ts.isIdentifier(n) ? n.text === "exports" : ts.isPropertyAccessExpression(n) && n.name.text === "exports" && ts.isIdentifier(n.expression) && n.expression.text === "module";
  const visit = (n: ts.Node): void => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      if (ts.isPropertyAccessExpression(n.left) && isExports(n.left.expression)) out.add(n.left.name.text);
      if (isExports(n.left) && ts.isObjectLiteralExpression(n.right)) for (const p of n.right.properties) if (p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))) out.add(p.name.text);
    }
    if (ts.isCallExpression(n) && n.expression.getText(js) === "Object.defineProperty" && n.arguments.length > 1 && isExports(n.arguments[0]) && ts.isStringLiteral(n.arguments[1])) out.add(n.arguments[1].text);
    ts.forEachChild(n, visit);
  };
  visit(js);
  out.delete("default");
  return [...out];
}
