// Finds the file an import means, the way Node does, but preferring a `.ts` file next to a `.js` name.
import { readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, join, resolve as absolute } from "node:path";

export type Found = { file: string } | { builtin: string } | null;

const endings = [".ts", ".tsx", ".mts", ".cts", ".js", ".mjs", ".cjs", ".jsx", ".json"];
const builtins = new Set(("assert buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path "
  + "perf_hooks process punycode querystring readline repl stream string_decoder sys timers tls trace_events tty url util v8 vm wasi worker_threads zlib").split(" "));

export function resolve(spec: string, from: string, require: boolean, aliases: (spec: string) => string | null): Found {
  if (spec.startsWith("node:")) return { builtin: spec.slice(5) };
  if (/^\.{0,2}\//.test(spec) || spec === "." || spec === "..") return found(asFile(absolute(dirname(from), spec)));
  const alias = aliases(spec);
  if (alias) return { file: alias };
  if (builtins.has(spec.split("/")[0])) return { builtin: spec };
  const parts = spec.split("/"), name = parts.splice(0, spec[0] === "@" ? 2 : 1).join("/"), rest = parts.join("/");
  const conditions = require ? ["node", "require", "default"] : ["node", "import", "module-sync", "default"];
  for (let dir = dirname(from); ; dir = dirname(dir)) {
    const own = manifest(dir);
    if (spec[0] === "#" && own) return own.imports ? found(target(own.imports, spec, dir, conditions)) : null;
    if (own?.name === name && own.exports) return found(target(own.exports, rest ? `./${rest}` : ".", dir, conditions));
    const home = join(dir, "node_modules", name), pkg = manifest(home);
    if (isFolder(home)) {
      if (pkg?.exports) return found(target(pkg.exports, rest ? `./${rest}` : ".", home, conditions));
      return found(rest ? asFile(join(home, rest)) : (pkg?.main ? asFile(join(home, pkg.main)) : null) ?? asFile(join(home, "index")));
    }
    if (dirname(dir) === dir) return null;
  }
}

/** True for files Node treats as CommonJS. */
export function isCommonJs(file: string): boolean {
  if (/\.cjs$/.test(file)) return true;
  if (!/\.js$/.test(file)) return false;
  for (let dir = dirname(file); ; dir = dirname(dir)) {
    const pkg = manifest(dir);
    if (pkg) return pkg.type !== "module";
    if (dirname(dir) === dir) return false;
  }
}

interface Manifest { name?: string; main?: string; type?: string; exports?: unknown; imports?: unknown }
const manifests = new Map<string, Manifest | null>();
function manifest(dir: string): Manifest | null {
  let m = manifests.get(dir);
  if (m === undefined) {
    const file = join(dir, "package.json");
    try { m = isFile(file) ? JSON.parse(readFileSync(file, "utf8")) as Manifest : null; } catch { m = null; }
    manifests.set(dir, m);
  }
  return m;
}

/** Like Node, uses the place a link leads to: pnpm keeps what a package needs next to the real one. */
const found = (file: string | null): Found => file ? { file: real(file) } : null;
/** Every question to the disk is asked once: from WSL, Windows folders take milliseconds to answer. */
export function once<T>(ask: (path: string) => T): (path: string) => T {
  const known = new Map<string, T>();
  return (path) => { let a = known.get(path); if (a === undefined) known.set(path, a = ask(path)); return a; };
}
export const real = once((p) => realpathSync.native(p));
type Kind = "file" | "folder" | "none";
const look = (p: string): Kind => { const s = statSync(p, { throwIfNoEntry: false }); return s?.isFile() ? "file" : s?.isDirectory() ? "folder" : "none"; };
/** What is in a folder, by lower-case name too. A whole list takes hardly longer than one question. */
const listed = once((dir): { exact: Map<string, Kind | "link">; lower: Set<string> } | null => {
  try {
    const all = readdirSync(dir, { withFileTypes: true });
    return { exact: new Map(all.map((e) => [e.name, e.isFile() ? "file" : e.isDirectory() ? "folder" : "link"])), lower: new Set(all.map((e) => e.name.toLowerCase())) };
  } catch { return null; }
});
const kind: (path: string) => Kind = once((path): Kind => {
  const p = absolute(path), dir = dirname(p), name = basename(p);
  if (dir === p) return look(p);
  if (kind(dir) !== "folder") return "none";
  const list = listed(dir);
  if (!list) return look(p); // a folder that may be entered but not listed
  const found = list.exact.get(name);
  // Windows finds `Main.ts` as `main.ts` too, so only the disk can tell.
  return found === undefined ? list.lower.has(name.toLowerCase()) ? look(p) : "none" : found === "link" ? look(p) : found;
});
export const isFolder = (p: string): boolean => kind(p) === "folder";
export const isFile = (p: string): boolean => kind(p) === "file";

function asFile(path: string): string | null {
  const typed = path.replace(/\.([cm]?)js(x?)$/, ".$1ts$2");
  if (typed !== path) for (const p of [typed, typed + "x"]) if (isFile(p)) return p;
  if (isFile(path)) return path;
  for (const e of endings) if (isFile(path + e)) return path + e;
  if (!isFolder(path)) return null;
  const main = manifest(path)?.main;
  if (main) { const f = asFile(join(path, main)); if (f) return f; }
  for (const e of endings) if (isFile(join(path, "index" + e))) return join(path, "index" + e);
  return null;
}

/** Looks a name up in the `exports` or `imports` of a package.json. */
function target(map: unknown, key: string, home: string, conditions: string[]): string | null {
  const pick = (t: unknown, star: string): string | null => {
    if (typeof t === "string") return t.startsWith("./") ? asFile(join(home, t.replaceAll("*", star))) : null;
    if (Array.isArray(t)) { for (const x of t) { const f = pick(x, star); if (f) return f; } return null; }
    if (t && typeof t === "object") for (const [c, x] of Object.entries(t)) if (conditions.includes(c)) { const f = pick(x, star); if (f) return f; }
    return null;
  };
  const isMap = !!map && typeof map === "object" && !Array.isArray(map) && Object.keys(map).some((k) => /^[.#]/.test(k));
  if (!isMap) return key === "." ? pick(map, "") : null;
  const entries = map as Record<string, unknown>;
  if (key in entries) return pick(entries[key], "");
  const patterns = Object.keys(entries).filter((k) => k.includes("*")).sort((a, b) => b.indexOf("*") - a.indexOf("*"));
  for (const p of patterns) {
    const [before, after] = p.split("*");
    if (key.startsWith(before) && key.endsWith(after) && key.length >= p.length) return pick(entries[p], key.slice(before.length, key.length - after.length));
  }
  return null;
}
