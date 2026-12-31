// Runs every case (or the ones named) in Node and as a translated Blood program, and compares the output.
import { readdirSync, mkdirSync, writeFileSync } from "node:fs"; // (Node 18.16 has no recursive readdirSync)
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import ts from "typescript";
import { readFileSync } from "node:fs";
import { translate, writeWorkspace } from "../dist/translate.js";

const here = dirname(fileURLToPath(import.meta.url));
const work = process.env.TS2BLOOD_WORK ?? join(process.env.HOME, "ts2blood-work");
const wanted = process.argv.slice(2);
const ending = /\.(ts|js|cjs)$/;
const cases = readdirSync(join(here, "cases")).filter((f) => ending.test(f)).map((f) => f.replace(ending, "")).filter((n) => !wanted.length || wanted.includes(n));
const source = (name) => join(here, "cases", readdirSync(join(here, "cases")).find((f) => ending.test(f) && f.replace(ending, "") === name));
const slow = new Set(["memory", "deep"]); // too many objects to free memory after every few
const heavy = new Set(["builtins", "exact"]); // for these after every few thousand
const run = (cmd, args, options = {}) => new Promise((done) => execFile(cmd, args, { timeout: 60_000, maxBuffer: 1 << 26, encoding: "utf8", ...options }, (e, stdout, stderr) => done({ code: e ? (typeof e.code === "number" ? e.code : `killed ${e.signal}`) : 0, stdout, stderr })));

// Cases that can't be translated yet are reported and left out of the program.
const good = [];
let bad = 0;
for (const name of cases) {
  try { translate([source(name)]); good.push(name); }
  catch (e) { bad++; console.log(`${name}: not translated\n  ${e.message.split("\n").slice(0, 3).join("\n  ")}`); }
}
if (good.length) {
  const dir = join(work, "build", "tests"), js = join(work, "build", "tests-js"), program = join(work, "out", "tests");
  mkdirSync(js, { recursive: true });
  const { blood, own } = translate(good.map(source));
  if (own.length) throw new Error(`Type errors in runtime/:\n${own.join("\n")}`);
  writeWorkspace(dir, blood);
  const t = Date.now();
  if (process.env.CHECK_ONLY) {
    const checked = await run("blood", ["check", "--all-errors", "app.main"], { cwd: dir, timeout: 150_000 });
    console.log((checked.stdout + checked.stderr).slice(0, 12000));
    console.log(`checked in ${((Date.now() - t) / 1000).toFixed(1)} s, exit ${checked.code}`);
    process.exit(checked.code ? 1 : 0);
  }
  // A change to the engine copy recompiles nearly everything, which takes minutes; otherwise it takes seconds.
  const built = await run("blood", ["build", "--dev", "app.main", "-o", program], { cwd: dir, timeout: 600_000 });
  if (built.code !== 0) { console.log(`build failed: ${built.code}\n${(built.stdout + built.stderr).slice(0, 6000)}`); process.exit(1); }
  console.log(`built in ${((Date.now() - t) / 1000).toFixed(1)} s`);
  const node = process.env.REFERENCE_NODE ?? "node";
  // Node gets the same files as plain JavaScript.
  writeFileSync(join(js, "package.json"), '{ "type": "module" }');
  const list = (dir) => readdirSync(join(here, "cases", dir), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? list(join(dir, e.name)) : [join(dir, e.name)]);
  for (const f of list("")) {
    mkdirSync(dirname(join(js, f)), { recursive: true });
    const text = readFileSync(join(here, "cases", f), "utf8");
    // Node 18 has no JSON imports, so there a JSON file becomes a module.
    if (f.endsWith(".json")) writeFileSync(join(js, f + ".js"), `export default ${text};`);
    if (f.endsWith(".ts")) writeFileSync(join(js, f.slice(0, -3) + ".js"), ts.transpileModule(text.replace(/\.json" with \{[^}]*\}/g, '.json.js"'), { compilerOptions: { target: ts.ScriptTarget.ES2024, module: ts.ModuleKind.ESNext } }).outputText);
    // Node 18 has no decorators either.
    else if (/\.js$/.test(f) && /^export class \w+ \{ accessor/m.test(text)) writeFileSync(join(js, f), ts.transpileModule(text, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText);
    else writeFileSync(join(js, f), text);
  }
  // Local time is tried in zones with and without summer time, with half hours, and on both sides of the date line.
  const zones = ["UTC", "America/Panama", "America/New_York", "America/St_Johns", "Europe/London", "Asia/Kolkata", "Australia/Lord_Howe", "Pacific/Apia"];
  const jobs = good.flatMap((n) => n === "zones" ? zones.map((TZ) => [n, `${n} in ${TZ}`, { ...process.env, TZ }]) : [[n, n, process.env]]);
  // Four cases at a time, so that the programs don't fill the memory together.
  await Promise.all([1, 2, 3, 4].map(async () => { while (jobs.length) await compare(...jobs.shift()); }));
  async function compare(test, name, env) {
    const file = join(js, test + (source(test).endsWith(".cjs") ? ".cjs" : ".js"));
    // With "stress" the program frees memory all the time, which shows anything it frees too early.
    const [a, b, c] = await Promise.all([run(node, [file], { env }), run(program, [test], { env }), slow.has(test) ? null : run(program, [test, heavy.has(test) ? "sparse" : "stress"], { env })]);
    if (c && (c.stdout !== a.stdout || c.code !== a.code)) {
      bad++;
      const x = a.stdout.split("\n"), y = c.stdout.split("\n"), i = x.findIndex((l, k) => l !== y[k]);
      console.log(`${name}: DIFFERENT while freeing memory all the time, exit ${c.code}, first at line ${i + 1}\n    node:  ${x[i]}\n    blood: ${y[i]}\n  ${c.stderr.slice(0, 300)}`);
    }
    if (a.stdout === b.stdout && a.code === b.code) { console.log(`${name}: ok (${a.stdout.split("\n").length - 1} lines)`); return; }
    bad++;
    const x = a.stdout.split("\n"), y = b.stdout.split("\n");
    const wrong = [...Array(Math.max(x.length, y.length)).keys()].filter((i) => x[i] !== y[i]);
    console.log(`${name}: DIFFERENT in ${wrong.length} of ${x.length - 1} lines, exit node ${a.code} blood ${b.code}`);
    for (const i of wrong.slice(0, Number(process.env.SHOW ?? 6))) console.log(`  line ${i + 1}\n    node:  ${x[i]}\n    blood: ${y[i]}`);
    if (b.stderr || a.stderr) console.log(`  errors: node ${a.stderr.slice(0, 300)}\n  blood ${b.stderr.slice(0, 400)}`);
  }
}
process.exit(bad ? 1 : 0);
