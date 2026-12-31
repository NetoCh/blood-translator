// The file that `check --report` writes: what stops a translation, grouped by reason, for people (Markdown) or programs (JSON).
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { Refused } from "./load.js";

export interface Place { file: string; line?: number; column?: number }
export interface Reason { reason: string; places: Place[] }
export interface Findings {
  project: string;
  start: string;
  files: number;
  reasons: string[]; // as the translation gives them: `file:line:column: reason`
  lacking: Map<string, string[]>;
}

const MARK = "Written by blood-translator check --report";

/** The most frequent reasons first. */
export function group(reasons: string[]): Reason[] {
  const all = new Map<string, Place[]>();
  for (const text of reasons) {
    const [, file, line, column, said] = /^(\/.*?)(?::(\d+):(\d+))?: ([^]*)$/.exec(text) ?? [text, "", undefined, undefined, text];
    const reason = said.replace(/^blood-translator cannot translate ([^]*) yet$/, "$1").replace(/\s+/g, " ").trim();
    all.set(reason, [...all.get(reason) ?? [], line ? { file, line: Number(line), column: Number(column) } : { file }]);
  }
  return [...all].map(([reason, places]) => ({ reason, places })).sort((a, b) => b.places.length - a.places.length);
}

/** A report may replace an older report, but nothing else. */
export function freeForReport(path: string): void {
  if (!existsSync(path)) return;
  if (statSync(path).isDirectory()) throw new Refused(`${path} is a folder. Name a file, for example: --report ${path}/blood-report.md`);
  if (!readFileSync(path, "utf8").slice(0, 400).includes(MARK)) throw new Refused(`${path} exists and is no report, so it stays as it is. Choose another name for the report`);
}

/** `short` makes the names of files in a text readable. */
export function writeReport(path: string, f: Findings, short: (path: string) => string): void {
  const reasons = group(f.reasons).map((r) => ({ reason: short(r.reason), places: r.places.map((p) => ({ ...p, file: short(p.file) })) }));
  const lacking = [...f.lacking].map(([name, files]) => ({ name, files: files.map(short) })).sort((a, b) => b.files.length - a.files.length);
  const facts = { written: new Date().toISOString(), project: f.project, start: short(f.start), files: f.files, translatable: !reasons.length };
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, /\.json$/i.test(path) ? JSON.stringify({ about: MARK, ...facts, stops: reasons, mayFail: lacking }, null, 2) + "\n" : page(facts, reasons, lacking));
}

function page(f: { written: string; project: string; start: string; files: number }, reasons: Reason[], lacking: { name: string; files: string[] }[]): string {
  const packaged = (file: string): boolean => /(^|\/)node_modules\//.test(file), total = reasons.reduce((n, r) => n + r.places.length, 0);
  const cell = (text: string): string => text.replace(/\|/g, "\\|"), out = [`# What blood-translator can't translate in ${f.project}`, "", `${MARK} on ${f.written.slice(0, 16).replace("T", " ")} UTC.`, "",
    `- Starting file: \`${f.start}\``, `- Files looked at: ${f.files}`, `- Places that stop the translation: ${total}`, `- Names that may make the program fail: ${lacking.length}`, ""];
  out.push("## What stops the translation", "");
  if (!total) out.push("Nothing. The project can be translated.", "");
  else {
    out.push("| Reason | In your code | In npm packages |", "|---|---:|---:|");
    for (const { reason, places } of reasons) { const n = places.filter((p) => packaged(p.file)).length; out.push(`| ${cell(reason)} | ${places.length - n} | ${n} |`); }
    out.push("");
    for (const { reason, places } of reasons) out.push(`### ${reason}`, "", ...places.map((p) => `- \`${p.file}${p.line ? `:${p.line}:${p.column}` : ""}\``), "");
  }
  if (lacking.length) {
    out.push("## What may fail when the program runs", "", "Translated programs don't have these names. A program only fails if it gets to one.", "");
    for (const { name, files } of lacking) out.push(`### ${name}`, "", ...files.map((x) => `- \`${x}\``), "");
  }
  return out.join("\n");
}
