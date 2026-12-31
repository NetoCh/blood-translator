// Runs Test262's strict-mode tests through the translator: those of the language, or with --root those of other folders. Each test runs in a process of its own.
// Usage: node tests/test262.mjs [--root test/built-ins,test/language] [--every N] [--from N] [--batch N] [--workers N] [PATH-PART...]
import { appendFileSync, readdirSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import ts from "typescript";
import { writeWorkspace, translateModule, library } from "../dist/translate.js";
import { Refused } from "../dist/load.js";
import { gather } from "../dist/modules.js";
import { emitMain } from "../dist/emit.js";

const work = process.env.TS2BLOOD_WORK ?? join(process.env.HOME, "ts2blood-work");
const corpus = join(work, "test262"), folders = [];
let every = 1, from = 0, size = 150, workers = 2, again = "", roots = ["test/language"];
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === "--every") every = Number(process.argv[++i]);
  else if (a === "--from") from = Number(process.argv[++i]);
  else if (a === "--batch") size = Number(process.argv[++i]);
  else if (a === "--workers") workers = Number(process.argv[++i]);
  else if (a === "--root") roots = process.argv[++i].split(",").map((r) => r.replace(/\/$/, ""));
  else if (a === "--again") again = process.argv[++i]; // results of an earlier run: every test is translated, but those that passed when run then aren't built again
  else folders.push(a);
}
const run = (cmd, args, options = {}) => new Promise((done) => execFile(cmd, args, { timeout: 20_000, maxBuffer: 1 << 26, encoding: "utf8", ...options }, (e, stdout, stderr) => done({ code: e ? (typeof e.code === "number" ? e.code : `killed ${e.signal}`) : 0, stdout, stderr })));
const results = []; // { path, outcome: pass | fail | refused | not-run, why }
const saved = join(work, "results", `translated-${roots.map((r) => r.split("/").slice(1).join("-")).join("+")}-${every}-${from}${again ? "-again" : ""}.json`);
mkdirSync(join(work, "results"), { recursive: true });
const before = new Set(again ? JSON.parse(readFileSync(again, "utf8")).filter((r) => r.outcome === "pass").map((r) => r.path) : []);
writeFileSync(saved + "l", "");
const note = (t, outcome, why = "") => { // also kept line by line, so that a long run can be read before it ends
  const r = { path: t.path, outcome, why: why.slice(0, 300) };
  results.push(r); appendFileSync(saved + "l", JSON.stringify(r) + "\n");
};

function* files(dir) {
  for (const e of readdirSync(join(corpus, dir), { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) {
    if (e.isDirectory()) yield* files(`${dir}/${e.name}`);
    else if (e.name.endsWith(".js") && !e.name.includes("_FIXTURE")) yield `${dir}/${e.name}`;
  }
}
const list = (meta, key) => {
  const inline = new RegExp(`^ *${key}: *\\[([^\\]]*)\\]`, "m").exec(meta), block = new RegExp(`^ *${key}: *\\r?\\n((?: *- .*\\r?\\n?)+)`, "m").exec(meta);
  return (inline ? inline[1].split(",") : block ? block[1].split("\n").map((l) => l.replace(/^ *- /, "")) : []).map((s) => s.trim()).filter(Boolean);
};
function read(path) {
  const source = readFileSync(join(corpus, path), "utf8"), meta = /\/\*---([\s\S]*?)---\*\//.exec(source)?.[1] ?? "";
  const negative = /^negative:/m.test(meta) ? { phase: /phase: *(\w+)/.exec(meta)?.[1], type: /type: *(\w+)/.exec(meta)?.[1] } : null;
  return { path, source, flags: list(meta, "flags"), includes: list(meta, "includes"), features: list(meta, "features"), negative };
}
/** The JavaScript of a test, or of a file it imports. Only decorators, accessors and `using` need TypeScript's lowering; everything else is translated as written. */
const harness = join(corpus, "ts2blood-harness.js"); // no such file: its text is put together below
const texts = new Map();
function given(file) {
  if (file === harness) return helper;
  if (!file.startsWith(join(corpus, "test") + "/") || !file.endsWith(".js")) return null;
  let text = texts.get(file);
  if (text !== undefined) return text;
  text = readFileSync(file, "utf8");
  if (/^negative:/m.test(text) && /\busing\b/.test(text)) return null; // read as a program is, because wrong uses of `using` are only found while checking types
  if (/\busing\b|\baccessor\b|(^|\s)@[\w(]/m.test(text.replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "")))
    text = ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.ESNext }, fileName: "test.ts" }).outputText;
  texts.set(file, text);
  return text;
}
/** Translates tests with the files they import. The library and the helpers come first. */
function toBlood(tests) {
  const paths = new Map(tests.map((t) => [join(corpus, t.path), t])), { modules } = gather([library, harness, ...paths.keys()], given);
  const units = [], blood = new Map(), at = modules.findIndex((m) => m.file === harness);
  modules.forEach((m, i) => {
    const t = paths.get(m.file), name = t ? t.id : `part${i}`;
    const unit = i <= at && kept[i] ? kept[i] : translateModule(m, name, units.reduce((n, u) => n + u.count, 0), !!t);
    if (i <= at) kept[i] = unit;
    unit.file = name;
    units.push(unit);
    blood.set(`${name}.blood`, unit.text);
  });
  // Which tests a file belongs to, in case Blood refuses it.
  const users = new Map();
  for (const [file, t] of paths) {
    const todo = [modules.findIndex((m) => m.file === file)], seen = new Set(todo);
    for (const i of todo) for (const n of [...modules[i].order, ...(modules[i].links?.asked.values() ?? [])]) if (n >= 0 && !seen.has(n)) { seen.add(n); todo.push(n); }
    for (const i of seen) users.set(units[i].file, [...(users.get(units[i].file) ?? []), t.id]);
  }
  blood.set("main.blood", emitMain(units, true, [0, at]));
  return { blood, users };
}
const kept = []; // the units of the library and the helpers, which are the same every time

// The helpers every test may use, translated once. They become globals.
const needed = ["assert.js", "sta.js", "doneprintHandle.js"];
const tests = [];
let seen = 0, left = 0;
for (const path of roots.flatMap((r) => [...files(r)])) {
  if (folders.length && !folders.some((f) => path.includes(f))) continue;
  if (seen++ % every !== from) continue;
  const t = read(path);
  if (t.flags.includes("noStrict") || t.flags.includes("raw")) { left++; continue; } // translated files are always strict
  if (/\$262\b/.test(t.source)) { note(t, "not-run", "needs the test host's own functions ($262)"); continue; }
  tests.push(t);
  for (const i of t.includes) if (!needed.includes(i)) needed.push(i);
}
const usable = needed.filter((f) => !/\$262\b/.test(readFileSync(join(corpus, "harness", f), "utf8")));
const helperText = usable.map((f) => readFileSync(join(corpus, "harness", f), "utf8")).join("\n;\n");
const names = ts.createSourceFile("h.js", helperText, ts.ScriptTarget.ESNext, true).statements.flatMap((s) =>
  ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) ? [s.name.text] : ts.isVariableStatement(s) ? s.declarationList.declarations.filter((d) => ts.isIdentifier(d.name)).map((d) => d.name.text) : []);
const helper = `var print = (...a) => console.log(...a);\n${helperText}\n;for (const [k, v] of Object.entries({ print, ${[...new Set(names)].join(", ")} })) Object.defineProperty(globalThis, k, { value: v, writable: true, configurable: true, enumerable: false });`;

// Translate everything first: that is quick, and shows what is refused.
const ready = [];
for (const t of tests) {
  t.id = `t${ready.length}`;
  try { for (const m of gather([join(corpus, t.path)], given).modules) translateModule(m, "x", 0, true); }
  catch (e) {
    const early = t.negative && (t.negative.phase === "parse" || t.negative.phase === "early" || t.negative.phase === "resolution");
    // An invalid program is refused for being invalid; everything else that is refused is something ts2blood can't do.
    if (e instanceof Refused) { note(t, early && !/cannot translate (?!assigning to)/.test(e.message) ? "pass" : "refused", e.message.replaceAll(corpus + "/", "")); continue; }
    note(t, "fail", `translator crashed: ${e.message}`); continue;
  }
  if (t.negative && t.negative.phase !== "runtime") { note(t, "fail", "should have been refused: " + t.negative.type); continue; }
  if (before.has(t.path)) { note(t, "pass", "passed in the earlier run"); continue; }
  ready.push(t);
}
console.log(`${tests.length} tests: ${ready.length} to build and run, ${results.length} settled by translating, ${left} left out because they are for code that is not strict`);

const batches = [];
for (let i = 0; i < ready.length; i += size) batches.push(ready.slice(i, i + size));
const cores = Number(process.env.JOBS ?? 6);
async function build(batch, w) {
  const dir = join(work, "build", `t262-${w}`), program = join(work, "out", `t262-${w}`);
  for (;;) {
    if (!batch.length) return null;
    const { blood, users } = toBlood(batch);
    writeWorkspace(dir, blood);
    const built = await run("blood", ["build", "--dev", "--all-errors", "app.main", "-o", program], { cwd: dir, timeout: 600_000 });
    if (built.code === 0) return program;
    // Tests whose Blood code is refused are recorded; the others get another try.
    const said = built.stdout + built.stderr, wrong = new Set([...said.matchAll(/app\/(\w+)\.blood/g)].flatMap((m) => users.get(m[1]) ?? []));
    if (!wrong.size) { for (const t of batch) note(t, "fail", `batch did not build: ${said.slice(0, 200)}`); return null; }
    for (const t of batch) if (wrong.has(t.id)) note(t, "fail", "Blood refused the code: " + (said.split("\n").find((l) => l.includes(`app/${t.id}.blood`)) ?? "").trim());
    batch = batch.filter((t) => !wrong.has(t.id));
    batch.kept = batch;
    current.set(w, batch);
  }
}
const current = new Map();
async function check(t, program) {
  const r = await run(program, [t.id]);
  if (t.negative) return note(t, r.code === 1 && r.stderr.includes(`Uncaught ${t.negative.type}`) ? "pass" : "fail", `expected ${t.negative.type}: ${r.stderr.slice(0, 200)}`);
  // These only show that the syntax is accepted; nobody listens to the promise of a file that doesn't exist.
  if (r.code === 1 && /dynamic-import\/syntax\/valid\//.test(t.path) && !t.flags.includes("async") && r.stderr.startsWith("Uncaught Error: Cannot find package")) return note(t, "pass");
  if (r.code !== 0 && r.code !== 13) return note(t, "fail", r.stderr.trim().split("\n")[0] || `exit ${r.code}`);
  if (t.flags.includes("async")) return note(t, r.stdout.includes("Test262:AsyncTestComplete") ? "pass" : "fail", r.stdout.slice(0, 200) || "never finished");
  note(t, "pass");
}
let at = 0;
const start = Date.now();
await Promise.all([...Array(Math.min(workers, batches.length)).keys()].map(async (w) => {
  while (at < batches.length) {
    const n = at++, batch = batches[n], t0 = Date.now();
    current.set(w, batch);
    const program = await build(batch, w), left = [...current.get(w)], count = left.length, t1 = Date.now();
    if (program) await Promise.all([...Array(Math.max(1, Math.floor(cores / workers))).keys()].map(async () => { while (left.length) await check(left.pop(), program); }));
    console.log(`batch ${n + 1}/${batches.length}: ${count} tests, built in ${((t1 - t0) / 1000).toFixed(0)} s, ran in ${((Date.now() - t1) / 1000).toFixed(0)} s (${((Date.now() - start) / 60000).toFixed(1)} min so far)`);
  }
}));
const count = (o) => results.filter((r) => r.outcome === o).length;
for (const r of roots) { const of = results.filter((x) => x.path.startsWith(r + "/")), n = (o) => of.filter((x) => x.outcome === o).length; if (roots.length > 1) console.log(`${r}: pass ${n("pass")}, fail ${n("fail")}, refused ${n("refused")}, not run ${n("not-run")}, of ${of.length}`); }
console.log(`pass ${count("pass")}, fail ${count("fail")}, refused ${count("refused")}, not run ${count("not-run")}, of ${results.length}`);
writeFileSync(saved, JSON.stringify(results, null, 1));
const groups = new Map();
for (const r of results) if (r.outcome === "fail" || r.outcome === "refused") {
  const why = r.why.replace(/^\S*test\/\S+?(:\d+:\d+)?: /, "").replace(/[«"'].*?[»"']/g, "…").replace(/\d+/g, "N").slice(0, 90), key = `${r.outcome}: ${why}`;
  groups.set(key, [...(groups.get(key) ?? []), r.path]);
}
for (const [k, p] of [...groups].sort((a, b) => b[1].length - a[1].length).slice(0, Number(process.env.SHOW ?? 30))) console.log(`${String(p.length).padStart(5)}  ${k}\n       ${p[0].replace("test/", "")}`);
