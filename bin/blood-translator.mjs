#!/usr/bin/env node
// The `blood-translator` command. Blood only runs in Linux, so in Windows this hands everything to WSL.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const home = join(dirname(fileURLToPath(import.meta.url)), "..");
const usage = `blood-translator: turns a TypeScript or JavaScript project into a Blood program

  blood-translator check [PATH]     Says whether a project can be translated, and what is missing
  blood-translator build [PATH]     Translates a project and builds a Linux program
  blood-translator run [PATH]       Builds a project and runs it
  blood-translator doctor           Checks that this computer has everything
  blood-translator setup            Downloads Blood, Clang and the JavaScript engine

PATH is a project's folder or the file the program starts with. Without it, the
starting file is looked for in the current folder: package.json, then names such
as src/index.ts and main.ts.

  --release         A faster program that takes longer to build (build, run)
  -o NAME           What to call the program (build)
  --out-dir FOLDER  Where to put the Blood code (build)
  --report FILE     Save everything that can't be translated to a file, grouped by
                    reason; as JSON if the name ends in .json (check)
  --all             Show every message instead of the first 30
  --version, --help
`;

let words = process.argv.slice(2);
if (!words.length || words[0] === "help" || words.some((w) => w === "--help" || w === "-h")) { process.stdout.write(usage); process.exit(0); }
if (words[0] === "--version" || words[0] === "-v") { console.log(JSON.parse(readFileSync(join(home, "package.json"), "utf8")).version); process.exit(0); }

const windows = process.platform === "win32";
const linux = (path) => path.replaceAll("\\", "/").replace(/^([A-Za-z]):(?=\/)/, (_, drive) => `/mnt/${drive.toLowerCase()}`);
const script = join(home, "scripts", "blood-translator.sh");
let done;
if (windows) {
  words = words.map((w) => w.startsWith("-") ? w : linux(w));
  const distribution = process.env.BLOOD_TRANSLATOR_WSL ? ["-d", process.env.BLOOD_TRANSLATOR_WSL] : [];
  const pass = ["BLOOD_TRANSLATOR_HOST/u", process.env.TS2BLOOD_WORK && "TS2BLOOD_WORK/u", process.env.WSLENV].filter(Boolean).join(":");
  done = spawnSync("wsl.exe", [...distribution, "--cd", process.cwd(), "--exec", "bash", "-l", linux(script), ...words],
    { stdio: "inherit", env: { ...process.env, BLOOD_TRANSLATOR_HOST: "windows", WSLENV: pass } });
} else if (process.platform === "linux") done = spawnSync("bash", [script, ...words], { stdio: "inherit" });
else { console.error("blood-translator runs in Linux, and in Windows through WSL."); process.exit(1); }

if (done.error) {
  console.error(windows && done.error.code === "ENOENT" ? "This needs WSL with Ubuntu. Install it with: wsl --install -d Ubuntu" : String(done.error));
  process.exit(1);
}
process.exit(done.status ?? 1);
