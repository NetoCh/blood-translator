// Type-checks a TypeScript file and lowers what only TypeScript has, leaving plain JavaScript.
import ts from "typescript";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { Script } from "node:vm";
import { isFile, isFolder, real } from "./resolve.js";

export interface Loaded {
  js: ts.SourceFile;
  /** `file:line:column` in the original file for a node of the lowered JavaScript. */
  where(node: ts.Node): string;
  problems: string[]; // type errors: reported, but like tsc they don't stop the translation
}

export class Refused extends Error {}

// ES2024 makes TypeScript lower decorators and `using`, and leave everything else as written.
const options: ts.CompilerOptions = {
  target: ts.ScriptTarget.ES2024,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  moduleDetection: ts.ModuleDetectionKind.Force,
  lib: ["lib.esnext.d.ts"],
  types: [],
  strict: true,
  useDefineForClassFields: true,
  sourceMap: true,
  noEmitOnError: false,
  skipLibCheck: true,
  allowJs: true,
  outDir: "/ts2blood-writes-nothing-here", // without it TypeScript refuses to emit `.js` files, as they would replace themselves
  resolveJsonModule: true,
  rewriteRelativeImportExtensions: true,
};

const globals = fileURLToPath(new URL("../runtime/globals.d.ts", import.meta.url));

/** Settings of the program's own tsconfig.json that change what its code means. */
const kept = ["strict", "noImplicitAny", "strictNullChecks", "strictPropertyInitialization", "experimentalDecorators", "emitDecoratorMetadata", "useDefineForClassFields",
  "jsx", "jsxFactory", "jsxFragmentFactory", "jsxImportSource", "paths", "pathsBasePath", "baseUrl", "customConditions", "noUncheckedIndexedAccess", "exactOptionalPropertyTypes"] as const;

function settings(file: string): ts.CompilerOptions {
  const path = ts.findConfigFile(dirname(file), ts.sys.fileExists);
  if (!path) return options;
  const { options: own } = ts.parseJsonConfigFileContent(ts.readConfigFile(path, ts.sys.readFile).config ?? {}, ts.sys, dirname(path));
  return { ...options, ...Object.fromEntries(kept.filter((k) => own[k] !== undefined).map((k) => [k, own[k]])) };
}

export interface Opened {
  load(file: string): Loaded;
  /** Looks up the short names a tsconfig.json gives to files with `paths`. */
  alias(from: string): (spec: string) => string | null;
}

/** Reads and type-checks the files of a program together with everything they import. */
export function open(files: string[]): Opened {
  const chosen = settings(files[files.length - 1]), host = ts.createCompilerHost(chosen, true);
  Object.assign(host, { fileExists: isFile, directoryExists: isFolder, realpath: real });
  const program = ts.createProgram([globals, ...files], chosen, host);
  return {
    alias: (from) => (spec) => {
      if (!chosen.paths && !chosen.baseUrl) return null;
      const hit = ts.resolveModuleName(spec, from, chosen, host).resolvedModule;
      return hit && !hit.isExternalLibraryImport && !/\.d\.[cm]?ts$/.test(hit.resolvedFileName) ? hit.resolvedFileName : null;
    },
    load(file) {
      const source = program.getSourceFile(file);
      if (!source || source.isDeclarationFile || (/\.[cm]?js$/.test(file) && !newer(source))) return parsed(file, readFileSync(file, "utf8"));
      const syntax = program.getSyntacticDiagnostics(source);
      if (syntax.length) throw new Refused(syntax.map(show).join("\n"));
      const found = program.getSemanticDiagnostics(source), broken = found.find((d) => never.has(d.code));
      if (broken) throw new Refused(show(broken));
      const problems = found.map(show);
      let js = "", map = "";
      program.emit(source, (name, data) => { if (name.endsWith(".map")) map = data; else js = data; });
      const lowered = toTree(file, js), lines = decodeMap(JSON.parse(map).mappings);
      return {
        js: lowered,
        problems,
        where(node) {
          const at = lowered.getLineAndCharacterOfPosition(node.getStart(lowered));
          const segments = lines[at.line] ?? [];
          let hit = segments[0];
          for (const seg of segments) if (seg[0] <= at.character) hit = seg;
          return hit ? `${file}:${hit[1] + 1}:${hit[2] + 1}` : file;
        },
      };
    },
  };
}

/** Found while checking types, but no JavaScript either: `using x;`, and a value in the head of `for...of`. */
const never = new Set([1155, 1190]);

/** True for JavaScript with decorators, `accessor` or `using`, which TypeScript lowers. */
function newer(n: ts.Node): boolean {
  if (ts.isDecorator(n) || n.kind === ts.SyntaxKind.AccessorKeyword) return true;
  if (ts.isVariableDeclarationList(n) && (n.flags & ts.NodeFlags.Using) === ts.NodeFlags.Using) return true; // also `await using`
  let found = false;
  const look = (c: ts.Node): void => { found ||= newer(c); };
  if (ts.canHaveModifiers(n)) n.modifiers?.forEach(look);
  ts.forEachChild(n, look);
  return found;
}

/** TypeScript doesn't allow `a?.#b`, but JavaScript does. */
const isWrong = (d: ts.Diagnostic): boolean => d.code !== 18030;

const mistake = (js: ts.SourceFile): ts.Diagnostic | undefined => (js as unknown as { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics.find(isWrong);
function spot(js: ts.SourceFile, d: ts.Diagnostic | undefined, added: number): string {
  if (d?.start === undefined) return "";
  const at = js.getLineAndCharacterOfPosition(d.start);
  return `:${at.line + 1}:${Math.max(1, at.character + 1 - (at.line ? 0 : added))}`;
}

/** A file that is JavaScript already. `added` is how much stands before the file's own text, on its first line. */
export function parsed(file: string, text: string, added = 0): Loaded {
  const js = toTree(file, text, added), wrong = mistake(js);
  if (wrong) throw new Refused(`${file}${spot(js, wrong, added)}: ${ts.flattenDiagnosticMessageText(wrong.messageText, " ")}`);
  return { js, problems: [], where(node) { const at = js.getLineAndCharacterOfPosition(node.getStart(js)); return `${file}:${at.line + 1}:${at.character + 1 - (at.line ? 0 : added)}`; } };
}

/** `await` outside functions is only read as such in modules, and a file may be one without importing or exporting anything. */
const asModule = { languageVersion: ts.ScriptTarget.ESNext, setExternalModuleIndicator: (f: ts.SourceFile): void => { (f as unknown as { externalModuleIndicator: boolean }).externalModuleIndicator = true; } };

function toTree(file: string, text: string, added = 0): ts.SourceFile {
  const js = ts.createSourceFile(file.replace(/\.[cm]?[jt]sx?$/, "") + ".js", text, asModule, true, ts.ScriptKind.JS);
  const wrong = syntaxProblem(js);
  if (wrong) throw new Refused(`${file}${spot(js, mistake(js), added)}: ${wrong}`);
  const names = staticConstructors(js);
  if (!names.length) return js;
  for (const at of names.reverse()) text = `${text.slice(0, at)}["constructor"]${text.slice(at + "constructor".length)}`;
  return toTree(file, text, added);
}

/** TypeScript takes a static method called `constructor` for the real one. */
function staticConstructors(js: ts.SourceFile): number[] {
  const found: number[] = [];
  const look = (n: ts.Node): void => {
    if (ts.isConstructorDeclaration(n) && n.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) {
      const at = n.modifiers.end + js.text.slice(n.modifiers.end).search(/constructor/);
      if (js.text.slice(n.modifiers.end, at).trim() === "") found.push(at);
    }
    ts.forEachChild(n, look);
  };
  if (/\bconstructor\b/.test(js.text)) look(js);
  return found;
}

/** TypeScript accepts some programs that aren't valid JavaScript, so Node's own parser has a look too. */
export function syntaxProblem(js: ts.SourceFile): string | null {
  let text = "", at = 0;
  const put = (from: number, to: number, instead: string): void => { text += js.text.slice(at, from) + instead; at = to; };
  for (const s of js.statements) {
    const start = s.getStart(js);
    if (ts.isImportDeclaration(s)) {
      const c = s.importClause, names = [c?.name, ...(c?.namedBindings ? ts.isNamespaceImport(c.namedBindings) ? [c.namedBindings.name] : c.namedBindings.elements.map((e) => e.name) : [])].filter((n) => !!n);
      put(start, s.end, names.map((n) => `const ${n.text} = 0;`).join(""));
    } else if (ts.isExportDeclaration(s)) put(start, s.end, "");
    else if (ts.isExportAssignment(s)) { put(start, s.expression.getStart(js), "void ("); put(s.expression.end, s.expression.end, ")"); }
    else if (ts.canHaveModifiers(s) && s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      const last = s.modifiers.filter((m) => m.kind === ts.SyntaxKind.ExportKeyword || m.kind === ts.SyntaxKind.DefaultKeyword).at(-1)!;
      const named = ts.isVariableStatement(s) || (s as ts.FunctionDeclaration).name;
      put(start, last.end, named ? "" : "void ");
      if (!named) put(s.end, s.end, ";");
    }
  }
  text += js.text.slice(at);
  // The check runs outside a module, where these two words mean nothing.
  const meta = (n: ts.Node): void => { if (ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.ImportKeyword) metas = true; ts.forEachChild(n, meta); };
  let metas = false;
  if (js.text.includes("import")) meta(js);
  if (metas) text = text.replace(/\bimport\s*\.\s*meta\b/g, "({}).meta");
  const stray = outside(js);
  if (stray) return stray;
  // In a block, as in a module, two functions can't share a name.
  try { new Script(`(async function () { "use strict"; {\n${text}\n} })`); return null; }
  catch (e) {
    const message = (e as Error).message;
    if (!(e instanceof SyntaxError)) return null;
    return message.startsWith("Invalid regular expression") ? wrongPattern(js) : message;
  }
}

/** What is only allowed inside a function, which the check's own function would hide. */
function outside(js: ts.SourceFile): string | null {
  let wrong: string | null = null;
  const look = (n: ts.Node): void => {
    if (wrong) return;
    if (ts.isReturnStatement(n)) { wrong = "Illegal return statement"; return; }
    if (ts.isMetaProperty(n) && n.keywordToken === ts.SyntaxKind.NewKeyword) { wrong = "new.target expression is not allowed here"; return; }
    if (ts.isFunctionLike(n) && !ts.isArrowFunction(n)) { if (n.name && ts.isComputedPropertyName(n.name)) look(n.name); return; }
    if (ts.isArrowFunction(n)) { n.parameters.forEach(target); target(n.body); return; }
    if (ts.isPropertyDeclaration(n)) { if (ts.isComputedPropertyName(n.name)) look(n.name); return; } // its value may use new.target
    if (ts.isClassStaticBlockDeclaration(n)) return;
    ts.forEachChild(n, look);
  };
  /** Inside an arrow function `return` is fine, but `new.target` still belongs to a function around it. */
  const target = (n: ts.Node): void => {
    if (ts.isReturnStatement(n)) { if (n.expression) target(n.expression); return; }
    if (ts.isArrowFunction(n) || !(ts.isFunctionLike(n) || ts.isPropertyDeclaration(n) || ts.isClassStaticBlockDeclaration(n) || ts.isMetaProperty(n))) ts.forEachChild(n, target);
    else look(n);
  };
  if (/\breturn\b|\bnew\s*\.\s*target\b/.test(js.text)) look(js);
  return wrong;
}

/** The first regular expression that is wrong. One that may only be newer than this Node is left to the engine. */
function wrongPattern(js: ts.SourceFile): string | null {
  let wrong: string | null = null;
  const look = (n: ts.Node): void => {
    if (wrong) return;
    if (!ts.isRegularExpressionLiteral(n)) return ts.forEachChild(n, look);
    const end = n.text.lastIndexOf("/"), pattern = n.text.slice(1, end), flags = n.text.slice(end + 1);
    const groups = pattern.replace(/\\./g, "").replace(/\[[^\]]*\]/g, ""); // in `[...]` these characters mean themselves
    for (const [, on, off] of groups.matchAll(/\(\?([a-z]*)-?([a-z]*):/g))
      if (new Set(on + off).size < (on + off).length) { wrong = `Invalid regular expression: /${pattern}/: Repeated flag in modifiers`; return; }
    if (groups.includes("(?-:")) { wrong = `Invalid regular expression: /${pattern}/: Invalid group`; return; }
    try { new RegExp(pattern, flags); }
    catch (e) {
      const message = (e as Error).message;
      if (!flags.includes("v") && !/\(\?(?=[ims-])[ims]*-?[ims]*:|\\[pP]\{/.test(pattern) && !(message.includes("Duplicate capture group") && pattern.includes("|"))) wrong = message;
    }
  };
  look(js);
  return wrong;
}

function show(d: ts.Diagnostic): string {
  const message = ts.flattenDiagnosticMessageText(d.messageText, "\n");
  if (!d.file || d.start === undefined) return message;
  const at = d.file.getLineAndCharacterOfPosition(d.start);
  return `${d.file.fileName}:${at.line + 1}:${at.character + 1}: ${message}`;
}

/** Source map lines as [column, source line, source column] entries. */
function decodeMap(mappings: string): [number, number, number][][] {
  const digits = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let line = 0, column = 0;
  return mappings.split(";").map((group) => {
    let at = 0;
    const row: [number, number, number][] = [];
    for (const seg of group.split(",")) {
      if (!seg) continue;
      const n: number[] = [];
      let value = 0, shift = 0;
      for (const ch of seg) {
        const d = digits.indexOf(ch);
        value += (d & 31) << shift;
        if (d & 32) shift += 5;
        else { n.push(value & 1 ? -(value >> 1) : value >> 1); value = 0; shift = 0; }
      }
      at += n[0];
      if (n.length >= 4) { line += n[2]; column += n[3]; row.push([at, line, column]); }
    }
    return row;
  });
}

export const readText = (path: string): string => readFileSync(path, "utf8");
