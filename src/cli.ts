// The commands that translate: build, run and check. bin/blood-translator.mjs starts this, in Linux.
import { closeSync, existsSync, mkdirSync, openSync, readSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { basename, dirname, join, relative, resolve } from "node:path";
import { Refused } from "./load.js";
import { findStart } from "./project.js";
import { freeForReport, group, writeReport } from "./report.js";
import { Untranslatable, translate, work, writeWorkspace, type Translated } from "./translate.js";

const say = (text: string): void => console.error(text);
/** Paths under the current folder without that folder. */
const short = (text: string): string => text.replaceAll(process.cwd() + "/", "");
const count = (n: number, what: string): string => `${n} ${what}${n === 1 ? "" : "s"}`;
const SHOWN = 30;
function list(lines: string[]): void {
  lines.slice(0, SHOWN).forEach((l) => say(short(l).replace(/^/gm, "  ")));
  if (lines.length > SHOWN) say(`  … and ${lines.length - SHOWN} more. --all shows them.`);
}

interface Asked { path: string; out: string; dir: string; release: boolean; all: boolean; report: string }
class Wrong extends Error {}

function read(command: string, words: string[]): Asked {
  const asked: Asked = { path: "", out: "", dir: "", release: false, all: false, report: "" };
  for (let i = 0; i < words.length; i++) {
    const w = words[i], value = (): string => words[++i] ?? wrong(`${w} needs a name after it`);
    if (command === "build" && (w === "-o" || w === "--output")) asked.out = value();
    else if (command === "build" && w === "--out-dir") asked.dir = value();
    else if (command !== "check" && w === "--release") asked.release = true;
    else if (command === "check" && w === "--report") asked.report = value();
    else if (w === "--all") asked.all = true;
    else if (w === "--") wrong("Translated programs can't read words from the command line yet");
    else if (w.startsWith("-")) wrong(`${command} doesn't know ${w}`);
    else if (asked.path) wrong("Name one file: the one the program starts with. The files it imports are found by themselves");
    else asked.path = w;
  }
  return asked;
}
function wrong(message: string): never { throw new Wrong(message); }

function main([command, ...words]: string[]): number {
  try {
    if (command !== "build" && command !== "run" && command !== "check") wrong(`There is no command "${command ?? ""}"`);
    return go(command, read(command, words));
  } catch (e) {
    if (e instanceof Wrong) { say(`${e.message}. See: blood-translator --help`); return 2; }
    if (e instanceof Refused) { say(short(e.message)); return 2; }
    throw e;
  }
}

function go(command: "build" | "run" | "check", asked: Asked): number {
  const start = findStart(asked.path || ".");
  if (start.why !== "named") say(`Starting file: ${short(start.file)} (${start.why})`);
  // Find out about a name that can't be used before minutes of work.
  const program = command === "build" ? resolve(asked.out || start.name) : "";
  if (program) free(program);
  const report = asked.report && resolve(asked.report);
  if (report) freeForReport(report);
  const save = (files: string[], reasons: string[], lacking: Map<string, string[]>): void => {
    if (!report) return;
    writeReport(report, { project: start.name, start: start.file, files: files.length, reasons, lacking }, short);
    say(`Report: ${short(report)}`);
  };

  let made: Translated;
  try { made = translate([start.file]); }
  catch (e) {
    if (!(e instanceof Untranslatable)) throw e;
    const all = e.reasons;
    say(`This can't be translated yet, because of ${count(all.length, "place")}:`);
    list(asked.all ? [all.join("\n")] : all);
    const modules = group(all).flatMap((r) => { const m = /^Node's "([^"]+)" module$/.exec(r.reason); return m ? [`${m[1]} (${count(r.places.length, "place")})`] : []; });
    if (modules.length) say(`Parts of Node it needs: ${modules.join(", ")}`);
    save(e.files, all, e.lacking);
    return 2;
  }
  if (made.problems.length) {
    say(`${count(made.problems.length, "type error")}, translated anyway:`);
    list(asked.all ? [made.problems.join("\n")] : made.problems);
  }
  if (made.lacking.size) {
    say("Not available in translated programs yet. The program fails if it gets to these:");
    for (const [name, files] of made.lacking) say(`  ${name} in ${short(files.slice(0, 3).join(", "))}${files.length > 3 ? ` and ${files.length - 3} more` : ""}`);
  }
  if (command === "check") {
    say(`${count(made.files.length, "file")} can be translated${made.lacking.size ? ", but see above" : ""}.`);
    save(made.files, [], made.lacking);
    return 0;
  }

  // Every program has its own folder, so that building one doesn't undo another's.
  const key = `${start.name}-${createHash("sha256").update(start.file).digest("hex").slice(0, 8)}`;
  const dir = asked.dir ? resolve(asked.dir) : join(work, "build", key), out = program || join(work, "out", key);
  if (!existsSync(join(work, "blood-js", "pkg", "web_js"))) return unready();
  const first = !existsSync(join(dir, "pkg", "web_js"));
  writeWorkspace(dir, made.blood);
  mkdirSync(dirname(out), { recursive: true });
  say(`Building ${count(made.files.length, "file")}${first ? ". The first time takes 1 to 4 minutes" : ""}…`);
  const began = Date.now();
  const built = spawnSync("blood", ["build", asked.release ? "--release" : "--dev", "app.main", "-o", out], { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28 });
  if (built.error) return built.error.code === "ENOENT" ? unready() : fail(String(built.error));
  if (built.status !== 0) return fail(`Blood refused the translated code. That is a mistake in blood-translator, not in your program.\n${built.stdout}${built.stderr}`);
  say(`Built in ${((Date.now() - began) / 1000).toFixed(0)} s.`);
  if (command === "run") {
    const ran = spawnSync(out, [], { stdio: "inherit" });
    if (ran.error) return fail(String(ran.error));
    return ran.status ?? 128 + ({ SIGINT: 2, SIGABRT: 6, SIGKILL: 9, SIGSEGV: 11, SIGTERM: 15 } as Record<string, number>)[ran.signal ?? "SIGTERM"];
  }
  const near = relative(process.cwd(), out), shown = near.startsWith("..") ? out : `./${near}`;
  say(`Program: ${shown}${asked.release ? "" : " (a quick build; --release makes a faster program)"}`);
  say(`Blood code: ${join(dir, "app")}`);
  say(`Run it with: ${process.env.BLOOD_TRANSLATOR_HOST === "windows" ? "wsl " : ""}${/\s/.test(shown) ? `"${shown}"` : shown}`);
  return 0;
}

const fail = (message: string): number => { say(message); return 1; };
const unready = (): number => fail("Blood isn't set up on this computer. blood-translator setup does that.");

/** A program may replace an older program, but nothing else. */
function free(path: string): void {
  if (!existsSync(path)) return;
  const other = basename(path) + "-app";
  if (statSync(path).isDirectory()) throw new Refused(`${path} is a folder. Choose another name for the program with -o, for example: -o ${other}`);
  const head = Buffer.alloc(4), file = openSync(path, "r");
  try { readSync(file, head, 0, 4, 0); } finally { closeSync(file); }
  if (head.toString("latin1") !== "\x7fELF") throw new Refused(`${path} exists and is no program, so it stays as it is. Choose another name with -o, for example: -o ${other}`);
}

process.exitCode = main(process.argv.slice(2));
