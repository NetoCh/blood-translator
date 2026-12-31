// Finds the file a project starts with, from what the project says about itself.
import ts from "typescript";
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { Refused } from "./load.js";

export interface Start {
  file: string;
  why: string;
  name: string; // for the program
}

const code = /(?<!\.d)\.[cm]?[jt]sx?$/;
const endings = [".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs", ".jsx"];
const usual = ["index", "main", "app", "cli", "server"];
/** Tools that make pages for a browser. */
const web = /(?:^|[\s/])(vite|next|nuxt|astro|webpack|parcel|react-scripts|ng|expo|remix|gatsby|vue-cli-service|electron)(?=\s|$)/;
const isFile = (p: string): boolean => existsSync(p) && statSync(p).isFile();
const isFolder = (p: string): boolean => existsSync(p) && statSync(p).isDirectory();

/** What to build for a file or folder that was named, or for the folder the command runs in. */
export function findStart(path: string): Start {
  if (!existsSync(path)) throw new Refused(`There is no ${path}`);
  if (!isFolder(path)) {
    if (!code.test(path)) throw new Refused(`${path} is no TypeScript or JavaScript file`);
    return { file: realpathSync(path), why: "named", name: basename(path).replace(code, "") };
  }
  const folder = resolve(path), root = projectOf(folder);
  let pkg: Record<string, any> = {};
  if (root) {
    try { pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8").replace(/^\uFEFF/, "")) ?? {}; }
    catch (e) { throw new Refused(`${join(root, "package.json")}: ${(e as Error).message}`); }
  }
  const home = root ?? folder;
  const name = (typeof pkg.name === "string" && pkg.name.replace(/^@[^/]*\//, "") || basename(home)).replace(/[^\w.-]/g, "-") || "program";
  const start = (file: string, why: string): Start => ({ file: realpathSync(file), why, name });

  if (root) {
    for (const key of ["start", "dev"]) {
      const file = !web.test(pkg.scripts?.[key]) && typeof pkg.scripts?.[key] === "string" ? fromScript(root, pkg.scripts[key], pkg.main) : null;
      if (file) return start(file, `the "${key}" script in package.json`);
    }
    const bins = typeof pkg.bin === "string" ? { [name]: pkg.bin } : pkg.bin && typeof pkg.bin === "object" ? pkg.bin as Record<string, unknown> : {};
    const files = [...new Set(Object.values(bins).map((b) => typeof b === "string" ? original(root, b) : null).filter((f) => f !== null))];
    if (files.length > 1) throw new Refused(several(files, root));
    if (files.length) return start(files[0], '"bin" in package.json');
    for (const key of ["main", "module"]) {
      const file = typeof pkg[key] === "string" ? original(root, pkg[key]) : null;
      if (file) return start(file, `"${key}" in package.json`);
    }
    const tool = ["start", "dev", "build"].map((key) => web.exec(pkg.scripts?.[key])?.[1]).find((t) => t);
    if (tool) throw new Refused(`${root} is a web app (its scripts run ${tool}). Web apps run in a browser, and Blood programs don't.\nA part that runs without a browser can be tried by naming its file, for example: blood-translator check src/logic.ts`);
    const inside = members(root, pkg.workspaces);
    if (inside.length) throw new Refused(`${root} holds several projects. Name one, for example: blood-translator check ${inside[0]}\n${inside.map((m) => `  ${m}`).join("\n")}`);
  }
  const places = [...new Set([join(home, "src"), home])];
  const found = places.flatMap((dir) => usual.map((n) => endings.map((e) => join(dir, n + e)).find(isFile)).filter((f) => f !== undefined));
  if (found.length > 1) throw new Refused(several(found, home));
  if (found.length) return start(found[0], "its usual name");
  for (const dir of places.filter(isFolder)) {
    const all = readdirSync(dir).filter((f) => code.test(f) && !/\.(config|test|spec)\.|^\./.test(f));
    if (all.length === 1) return start(join(dir, all[0]), "the only file there");
  }
  throw new Refused(`Can't tell which file ${home} starts with. Name it, for example: blood-translator build src/start.ts`);
}

const several = (files: string[], root: string): string =>
  `Several files could be the start. Name one, for example: blood-translator build ${relative(root, files[0])}\n${files.map((f) => `  ${relative(root, f)}`).join("\n")}`;

/** The projects inside a repository with workspaces of npm, Yarn or pnpm. */
function members(root: string, workspaces: any): string[] {
  let patterns: unknown[] = Array.isArray(workspaces) ? workspaces : Array.isArray(workspaces?.packages) ? workspaces.packages : [];
  const pnpm = join(root, "pnpm-workspace.yaml");
  if (isFile(pnpm)) patterns = [...patterns, ...[.../^packages:\s*\n((?:\s*(?:-.*|#.*)?\n?)*)/m.exec(readFileSync(pnpm, "utf8"))?.[1].matchAll(/^\s*-\s*["']?([^"'\s#]+)/gm) ?? []].map((m) => m[1])];
  const found = patterns.filter((p) => typeof p === "string" && !p.startsWith("!")).flatMap((p) => {
    const [before, star] = (p as string).replace(/^\.\//, "").split(/\/?\*/, 2);
    return star === undefined ? [before] : isFolder(join(root, before)) ? readdirSync(join(root, before)).map((d) => join(before, d)) : [];
  });
  return [...new Set(found)].filter((d) => isFile(join(root, d, "package.json"))).sort();
}

function projectOf(folder: string): string | null {
  for (let dir = folder; ; dir = dirname(dir)) {
    if (isFile(join(dir, "package.json"))) return dir;
    if (dirname(dir) === dir || existsSync(join(dir, ".git"))) return null;
  }
}

/** The file that a script such as `node --watch dist/main.js` runs. */
function fromScript(root: string, script: string, main: unknown): string | null {
  for (const part of script.split(/&&|\|\||[;|&]/)) {
    const words = (part.match(/"[^"]*"|'[^']*'|\S+/g) ?? []).map((w) => w.replace(/^["']|["']$/g, ""));
    const at = words.findIndex((w) => /^(node|tsx|ts-node|ts-node-esm|ts-node-dev|tsnd|nodemon|bun)$/.test(w));
    if (at < 0) continue;
    for (const w of words.slice(at + 1)) {
      if (w.startsWith("-")) continue;
      const file = original(root, w === "." && typeof main === "string" ? main : w);
      if (file) return file;
    }
  }
  return null;
}

/** The file someone wrote for a path that may be a compiled one: `src/main.ts` for `dist/main.js`. */
function original(root: string, path: string): string | null {
  const full = join(root, path), config = ts.findConfigFile(root, ts.sys.fileExists);
  let out: string | undefined, from: string | undefined;
  if (config) {
    const { options } = ts.parseJsonConfigFileContent(ts.readConfigFile(config, ts.sys.readFile).config ?? {}, ts.sys, dirname(config));
    out = options.outDir && resolve(options.outDir);
    from = options.rootDir && resolve(options.rootDir);
  }
  const outs = [out, ...["dist", "build", "lib", "out"].map((d) => join(root, d))].filter((d) => d !== undefined && d !== root) as string[];
  const inside = outs.find((d) => full === d || full.startsWith(d + "/"));
  if (inside) for (const dir of [from, join(root, "src"), root]) {
    const file = dir && dir !== inside && written(join(dir, relative(inside, full)));
    if (file && !outs.some((d) => file.startsWith(d + "/"))) return file;
  }
  return written(full);
}
function written(path: string): string | null {
  const bare = path.replace(/\.([cm]?)js(x?)$/, "");
  const names = [...(bare !== path ? [".ts", ".tsx", ".mts", ".cts"].map((e) => bare + e) : []), path, ...endings.map((e) => path + e), ...endings.map((e) => join(path, "index" + e))];
  return names.find((p) => code.test(p) && isFile(p)) ?? null;
}
