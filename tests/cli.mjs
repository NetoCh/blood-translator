// Tests the command itself: which file it starts with, what it says, and whether the programs it builds run.
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const command = join(dirname(fileURLToPath(import.meta.url)), "..", "bin", "blood-translator.mjs");
const top = mkdtempSync(join(tmpdir(), "blood-translator-"));
let bad = 0, n = 0;
const check = (name, ok, seen) => { if (ok) console.log(`${name}: ok`); else { bad++; console.log(`${name}: WRONG\n  ${String(seen).replaceAll("\n", "\n  ")}`); } };
function project(files, name = `project-${++n}`) {
  const dir = join(top, name);
  mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), typeof text === "string" ? text : JSON.stringify(text)); }
  return dir;
}
const run = (cwd, ...args) => new Promise((done) => execFile(process.execPath, [command, ...args], { cwd, encoding: "utf8", timeout: 600_000 }, (e, out, err) => done({ code: e ? e.code : 0, out, err })));
const hi = "console.log('hi');";

// Name, files, arguments, folder to run in, exit code, and what the messages must contain.
const cases = [
  ["start script", { "package.json": { scripts: { start: "node dist/server.js" } }, "src/server.ts": hi, "src/index.ts": hi, "tsconfig.json": { compilerOptions: { outDir: "dist", rootDir: "src" } } }, [], "", 0, 'Starting file: src/server.ts (the "start" script'],
  ["start script with a build first", { "package.json": { scripts: { start: "tsc && node -r dotenv/config ./build/a/b.js --port 1" } }, "src/a/b.ts": hi, "build/a/b.js": hi }, [], "", 0, "Starting file: src/a/b.ts"],
  ["dev script", { "package.json": { scripts: { start: "vite", dev: "tsx watch src/run.ts" } }, "src/run.ts": hi }, [], "", 0, 'src/run.ts (the "dev" script'],
  ["node .", { "package.json": { main: "lib/go.js", scripts: { start: "node ." } }, "lib/go.js": hi }, [], "", 0, "Starting file: lib/go.js"],
  ["bin", { "package.json": { bin: { tool: "./bin/tool.js" } }, "bin/tool.js": "#!/usr/bin/env node\n" + hi }, [], "", 0, 'bin/tool.js ("bin"'],
  ["two bins", { "package.json": { bin: { a: "a.js", b: "b.js" } }, "a.js": hi, "b.js": hi }, [], "", 2, "Several files could be the start"],
  ["main that was compiled", { "package.json": { main: "./dist/index.js" }, "src/index.ts": hi, "dist/index.js": "broken(" }, [], "", 0, 'src/index.ts ("main"'],
  ["main without its source", { "package.json": { main: "dist/index.js" }, "dist/index.js": hi }, [], "", 0, "dist/index.js"],
  ["from a folder inside", { "package.json": { main: "main.ts" }, "main.ts": hi, "src/deep/x.ts": hi }, [], "src/deep", 0, "main.ts"],
  ["web app", { "package.json": { scripts: { dev: "node tools/x.mjs build && vite" } }, "tools/x.mjs": hi, "src/main.tsx": hi }, [], "", 2, "is a web app (its scripts run vite)"],
  ["file named in a web app", { "package.json": { scripts: { dev: "vite" } }, "src/logic.ts": hi }, ["src/logic.ts"], "", 0, "1 file can be translated."],
  ["several projects, npm", { "package.json": { workspaces: ["packages/*"] }, "packages/b/package.json": {}, "packages/a/package.json": {}, "packages/notes/x.md": "" }, [], "", 2, "holds several projects", "check packages/a\n  packages/a\n  packages/b"],
  ["several projects, pnpm", { "package.json": { scripts: { dev: "turbo run dev" } }, "pnpm-workspace.yaml": "packages:\n  - \"apps/*\"\n  # own\n  - tool\ncatalog:\n  - \"no/*\"\n", "apps/a/package.json": {}, "tool/package.json": {}, "no/n/package.json": {} }, [], "", 2, "check apps/a\n  apps/a\n  tool"],
  ["no package.json", { "src/main.ts": hi, "src/other.ts": hi }, [], "", 0, "src/main.ts (its usual name)"],
  ["only one file", { "hello.js": hi, "hello.test.js": hi, "vite.config.ts": hi }, [], "", 0, "hello.js (the only file there)"],
  ["two usual names", { "index.ts": hi, "main.ts": hi }, [], "", 2, "Name one, for example: blood-translator build index.ts"],
  ["nothing to start", { "a.ts": hi, "b.ts": hi }, [], "", 2, "Can't tell which file"],
  ["named folder", { "x/package.json": { main: "z.js" }, "x/z.js": hi }, ["x"], "", 0, "x/z.js"],
  ["named file", { "a b.ts": hi, "index.ts": "broken(" }, ["a b.ts"], "", 0, "1 file can be translated."],
  ["file that isn't there", {}, ["gone.ts"], "", 2, "There is no gone.ts"],
  ["broken package.json", { "package.json": "{", "index.ts": hi }, [], "", 2, "package.json"],
  ["every missing part at once", { "index.ts": "import fs from 'fs';\nimport './b.ts';\nimport http from 'node:http';\nimport 'not-there';\nfs.existsSync(''); http.get('');", "b.ts": "import { readFileSync } from 'fs';\nlet x = ;" , "c.ts": hi }, [], "", 2,
    "index.ts:1:16: blood-translator cannot translate Node's \"fs\"", "index.ts:4:8: cannot find 'not-there'", "Parts of Node it needs: fs (1 place), http (1 place)", "b.ts:2:9", "because of 4 places"],
  ["problems of different kinds together", { "index.ts": "import fs from 'fs';\nimport defer * as d from './d.js';\nimport css from './x.css' with { type: 'css' };\nimport { gone } from './d.js';\nexport * from 'os';\nconsole.log(fs, d, css, gone);", "d.js": "import { a, b } from './all.js'; import broken from './broken.js'; import(name); console.log(a, b, broken);", "all.js": "export * from 'path';", "broken.js": "let x = ;\nimport 'http';" }, [], "", 2,
    "because of 8 places", "index.ts:1:16: blood-translator cannot translate Node's \"fs\"", "index.ts:2:1: blood-translator cannot translate `import defer`", "for \"./x.css\"", "d.js has no export named \"gone\"", "Node's \"os\"", "broken.js:1:9: Unexpected token", "Node's \"path\""],
  ["compiled packages", { "index.js": "console.log(require('./a.node'));", "a.node": "MZ\u0000", "package.json": {} }, [], "", 2, "a.node: Compiled code"],
  ["places in older files", { "index.js": "const fs = require('fs'); module.exports = 1;", "package.json": {} }, [], "", 2, "index.js:1:20: blood-translator"],
  ["what isn't available", { "index.js": "if (typeof fetch === 'undefined') console.log(process.argv);" }, [], "", 0, "process in index.js", "but see above"],
  ["type errors", { "index.ts": "const a: number = 'x'; console.log(a);" }, [], "", 0, "1 type error, translated anyway", "index.ts:1:7"],
  ["strict settings of a project", { "tsconfig.json": { compilerOptions: { strict: true, noUncheckedIndexedAccess: true, exactOptionalPropertyTypes: true, experimentalDecorators: true, useDefineForClassFields: false } }, "index.ts": "const a = [1]; console.log(a[0]);" }, [], "", 0, "1 file can be translated."],
  ["loose settings of a project", { "tsconfig.json": { compilerOptions: { strict: false } }, "index.ts": "const a = [1]; console.log(a[0]);" }, [], "", 0, "1 file can be translated."],
  ["two files", { "a.ts": hi, "b.ts": hi }, ["a.ts", "b.ts"], "", 2, "Name one file"],
  ["unknown option", { "a.ts": hi }, ["a.ts", "--fast"], "", 2, "doesn't know --fast"],
];
await Promise.all([1, 2, 3, 4].map(async () => {
  while (cases.length) {
    const [name, files, args, sub, code, ...texts] = cases.shift(), dir = project(files), r = await run(join(dir, sub), "check", ...args);
    check(name, r.code === code && texts.every((t) => r.err.includes(t)), `exit ${r.code}, expected ${code} with ${texts.join(" / ")}\n${r.err}${r.out}`);
  }
}));

if (process.argv[2] !== "--quick") {
  // The name has everything that a shell could trip over.
  const dir = project({
    "package.json": { name: "@me/my-app", type: "module", scripts: { start: "node dist/main.js" } }, "tsconfig.json": { compilerOptions: { outDir: "dist", rootDir: "src" } },
    "src/main.ts": "import { add } from './lib/add.js';\nimport data from './data.json' with { type: 'json' };\nconsole.log(add(1, 2), data.a);\nif (data.a) throw new Error('last');", "src/lib/add.ts": "export const add = (a: number, b: number): number => a + b;", "src/data.json": { a: 5 },
  }, "it's $HOME & more");
  let r = await run(dir, "run");
  check("run", r.code === 1 && r.out === "3 5\n" && r.err.includes("Error: last"), `exit ${r.code}\n${r.out}${r.err}`);
  writeFileSync(join(dir, "my-app"), "notes");
  r = await run(dir, "build");
  check("build keeps a file that is no program", r.code === 2 && readFileSync(join(dir, "my-app"), "utf8") === "notes" && r.err.includes("-o my-app-app"), r.err);
  r = await run(dir, "build", "-o", "src");
  check("build keeps a folder", r.code === 2 && r.err.includes("is a folder"), r.err);
  r = await run(dir, "build", "-o", "out file");
  check("build", r.code === 0 && existsSync(join(dir, "out file")) && r.err.includes('Run it with: "./out file"'), `exit ${r.code}\n${r.err}`);
  r = await run(dir, "build", "-o", "out file");
  check("build again", r.code === 0 && !r.err.includes("The first time"), `exit ${r.code}\n${r.err}`);
}
// pnpm: a package is a link, and what it needs lies next to the place the link leads to.
const linked = project({
  "package.json": { type: "module" }, "main.js": "import { a } from 'a'; console.log(a);",
  "node_modules/.pnpm/a@1/node_modules/a/package.json": { type: "module", exports: "./a.js" }, "node_modules/.pnpm/a@1/node_modules/a/a.js": "export { b as a } from 'b';",
  "node_modules/.pnpm/a@1/node_modules/b/package.json": { type: "module", exports: "./b.js" }, "node_modules/.pnpm/a@1/node_modules/b/b.js": "export const b = 1;",
});
symlinkSync(join(linked, "node_modules/.pnpm/a@1/node_modules/a"), join(linked, "node_modules/a"));
const problems = project({ "package.json": { name: "p", type: "module" }, "index.js": "import 'fs'; import 'a|b'; import 'pkg'; import { no } from './e.js'; console.log(process.argv, no);", "e.js": "export {};", "x/old.txt": "mine", "node_modules/pkg/package.json": { main: "p.js" }, "node_modules/pkg/p.js": "require('fs');" });
let r = await run(problems, "check", "--report", "out/r.md");
const page = readFileSync(join(problems, "out/r.md"), "utf8");
check("report", r.code === 2 && r.err.includes("Report: out/r.md") && ["in p\n", "| Node's \"fs\" module | 1 | 1 |", "| cannot find 'a\\|b' | 1 | 0 |", "- `index.js:1:8`", "### e.js has no export named \"no\"", "- `node_modules/pkg/p.js:1:9`", "### process\n\n- `index.js`"].every((t) => page.includes(t)), r.err + page);
r = await run(problems, "check", "--report", "r.json");
const data = JSON.parse(readFileSync(join(problems, "r.json"), "utf8"));
check("report as JSON", r.code === 2 && data.translatable === false && data.files === 3 && data.stops[0].places[0].line === 1 && data.stops[0].places.length === 2 && data.mayFail[0].name === "process", JSON.stringify(data));
r = await run(problems, "check", "--report", "x/old.txt");
check("report keeps other files", r.code === 2 && readFileSync(join(problems, "x/old.txt"), "utf8") === "mine" && r.err.includes("is no report"), r.err);
r = await run(problems, "check", "--report", "x");
check("report keeps a folder", r.code === 2 && r.err.includes("is a folder"), r.err);
writeFileSync(join(problems, "index.js"), hi);
r = await run(problems, "check", "--report", "out/r.md");
check("report again, without problems", r.code === 0 && readFileSync(join(problems, "out/r.md"), "utf8").includes("Nothing. The project can be translated."), r.err);
r = await run(linked, "check");
check("linked packages", r.code === 0 && r.err.includes("3 files can be translated"), r.err);
r = await run(top, "--help");
check("help", r.code === 0 && r.out.includes("blood-translator check"), r.out + r.err);
r = await run(top, "bild");
check("unknown command", r.code === 2 && r.err.includes('no command "bild"'), r.err);
r = await run(top, "doctor");
check("doctor", r.code === 0 && r.out.includes("Everything is there."), r.out + r.err);
rmSync(top, { recursive: true });
console.log(bad ? `${bad} wrong` : "all ok");
process.exit(bad ? 1 : 0);
