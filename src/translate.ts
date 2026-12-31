// Translates a program to Blood, and writes it to a folder that Blood can build.
import { join, dirname, basename } from "node:path";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Refused } from "./load.js";
import { gather, type Module } from "./modules.js";
import { lower, bloodName } from "./lower.js";
import { emitMain, emitUnit, type ProgramUnit } from "./emit.js";

const here = dirname(fileURLToPath(import.meta.url));
const runtime = join(here, "..", "runtime");
export const library = join(runtime, "library.ts");

export interface Translated {
  blood: Map<string, string>;
  problems: string[]; // type errors
  own: string[]; // type errors in our own runtime files: only for our tests, as a project's stricter settings find some too
  files: string[];
  /** What Node has and translated programs don't, with the files that use it. */
  lacking: Map<string, string[]>;
}

/** Everything that stops a translation. */
export class Untranslatable extends Refused {
  constructor(readonly reasons: string[], readonly files: string[], readonly lacking: Map<string, string[]>) { super(reasons.join("\n")); }
}

/** Names of Node and browsers that nothing here provides. A program only fails when it gets to one of them. */
const absent = new Set(("process Buffer fetch Request Response Headers FormData Blob File URL URLSearchParams TextEncoder TextDecoder AbortController AbortSignal Event EventTarget "
  + "MessageChannel MessagePort BroadcastChannel WebSocket ReadableStream WritableStream TransformStream structuredClone atob btoa crypto navigator window document "
  + "localStorage sessionStorage location requestAnimationFrame XMLHttpRequest Worker DOMException").split(" "));

export function translate(files: string[]): Translated {
  const blood = new Map<string, string>(), lacking = new Map<string, string[]>(), refused: string[] = [], units: ProgramUnit[] = [], taken = new Set(["main"]);
  const { modules } = gather([library, ...files], undefined, refused);
  for (const m of modules) {
    const ours = m.file.startsWith(runtime);
    let name = (ours ? "ts2b_" : "") + bloodName(basename(m.file).replace(/\.\w+$/, ""));
    for (let i = 2; taken.has(name); i++) name = `${name.replace(/_\d+$/, "")}_${i}`;
    taken.add(name);
    try {
      const unit = translateModule(m, name, units.reduce((n, u) => n + u.count, 0), files.includes(m.file));
      blood.set(`${name}.blood`, unit.text);
      if (!ours) for (const [, used] of new Set(unit.text.matchAll(/\bjs\.global\(mut vm, "(\w+)"\)/g)))
        if (absent.has(used) && !lacking.get(used)?.includes(m.file)) lacking.set(used, [...lacking.get(used) ?? [], m.file]);
      units.push(unit);
    } catch (e) {
      if (ours) throw e;
      refused.push(e instanceof Refused ? e.message : `${m.file}: blood-translator broke on this file (${(e as Error).message})`);
    }
  }
  const used = modules.map((m) => m.file).filter((f) => !f.startsWith(runtime));
  if (refused.length) throw new Untranslatable(refused.flatMap((r) => r.split(/\n(?=\/)/)), used, lacking); // one message may list several, and some have several lines
  blood.set("main.blood", emitMain(units, files.length > 1));
  const wrong = (ours: boolean): string[] => modules.filter((m) => m.file.startsWith(runtime) === ours).flatMap((m) => m.loaded.problems);
  return { blood, problems: wrong(false), own: wrong(true), files: used, lacking };
}

/** Translates one file. Its functions get the numbers from `firstId` on. */
export function translateModule(m: Module, name: string, firstId: number, entry: boolean): ProgramUnit & { text: string } {
  const { fns } = lower(m.loaded.js, m.loaded.where, firstId, m.links);
  return {
    file: basename(m.file).replace(/\.[cm]?[jt]sx?$/, ""), namespace: `app.${name}`, firstId, count: fns.length, entry,
    linked: !!m.links, order: m.order, commonJs: m.links?.commonJs, text: emitUnit(`app.${name}`, basename(m.file), fns),
  };
}

export const work = process.env.TS2BLOOD_WORK || join(process.env.HOME ?? ".", "ts2blood-work");

/** A Blood workspace holding the engine copy, the runtime and the translated program. */
export function writeWorkspace(dir: string, blood: Map<string, string>): void {
  const engine = join(dir, "pkg", "web_js");
  mkdirSync(join(dir, "app"), { recursive: true });
  const original = join(work, "blood-js", "pkg", "web_js");
  if (!existsSync(engine)) cpSync(original, engine, { recursive: true });
  // Start from the engine's own files every time, so that changes from an older ts2blood don't stay.
  const patched = new Map(readdirSync(original).filter((f) => f.endsWith(".blood")).map((f) => [f, readFileSync(join(original, f), "utf8")]));
  // Listening to a promise that already failed counts as handling it.
  let heard = 0;
  for (const [file, text] of patched) patched.set(file, text.replace(/\.Rejected => (enqueue_reaction\(mut vm, \w+, true, vm\.heap\.promises\[(\w+)\]\.value\))/g, (_, call, i) => { heard++; return `.Rejected => { open_heard(mut vm, ${i}); ${call} }`; }));
  if (heard !== 4) throw new Error("The engine's promise code isn't the version ts2blood knows");
  for (const { file, after, cut, add } of hooks) patched.set(file, change(patched.get(file)!, after, cut ?? "", add, file));
  for (const [file, text] of patched) put(join(engine, file), text);
  for (const f of ["open", "repair", "tables"]) put(join(engine, `ts2blood_${f}.blood`), readFileSync(join(runtime, `${f}.blood`), "utf8"));
  cpSync(join(runtime, "js"), join(dir, "pkg", "js"), { recursive: true });
  cpSync(join(work, "blood-js", "package.lock"), join(dir, "package.lock"), { recursive: false });
  put(join(dir, "workspace.blood"), 'Workspace {\n    toolchain: "0.0.26"\n    members: ["pkg/*", "app"]\n}\n');
  put(join(dir, "app", "package.blood"), 'Package {\n    name: "app"\n    version: "0.1.0"\n    entry: "app.main"\n    caps: [.Clock, .Env, .Fs, .Stdio]\n    ffi: Ffi { symbols: ["setrlimit", "memset"] }\n    deps: [Dep { name: "web_js" }, Dep { name: "js", caps: [.Clock, .Env, .Fs, .Stdio] }]\n}\n');
  // Files that an earlier translation left here would be compiled too.
  for (const f of readdirSync(join(dir, "app"))) if (f.endsWith(".blood") && !blood.has(f) && readFileSync(join(dir, "app", f), "utf8").slice(0, 600).includes("by ts2blood. Changes here are lost")) rmSync(join(dir, "app", f), {});
  for (const [name, text] of blood) put(join(dir, "app", name), text);
}
/** Changes to the engine's copy: where it goes on with a generator, translated ones run their Blood function. */
const hooks: { file: string; after: string; cut?: string; add: string }[] = [
  // Dates read the computer's clock instead of the engine's made-up one.
  { file: "es_stdlib.blood", after: "priv fn construct_date(\n    mut vm: Vm,\n    args: Vec<Value>,\n) -> Value needs { HostBridge } fails { ExecError } {\n", add: "    open_clock(mut vm)?\n" },
  { file: "es_stdlib.blood", after: "pub fn intl_dtf_format(\n    mut vm: Vm,\n    receiver: Value,\n    args: Vec<Value>,\n) -> Value needs { HostBridge } fails { ExecError } {\n", add: "    open_clock(mut vm)?\n" },
  { file: "vm_natives.blood", after: "priv fn call_native_date(mut vm: Vm, native_id: u32, receiver: Value, args: Vec<Value>) -> Value needs { HostBridge } fails { ExecError } {\n", add: "    open_clock(mut vm)?\n" },
  { file: "es_temporal.blood", after: "priv fn t_dispatch_now(mut vm: Vm, op: u32, args: Vec<Value>) -> Value needs { HostBridge } fails { ExecError } {\n", add: "    open_clock(mut vm)?\n" },
  { file: "es_intl_dtf.blood", after: "priv fn dtf_format_arg_parts(\n    mut vm: Vm,\n    cfg: DtfConfig,\n    args: Vec<Value>,\n) -> Vec<(str, str)> needs { HostBridge } fails { ExecError } {\n", add: "    open_clock(mut vm)?\n" },
  { file: "vm.blood", after: "    priv gc_active_roots: Vec<Value> = []\n", add: "    pub kept: Kept = Kept {}\n" },
  // A promise job starts with nothing else running, so translated code may free memory in it.
  { file: "es_promises.blood", after: "    vm.gc_active_roots.push(.Generator(gid))\n    vm.gc_active_roots.push(value)\n", add: "    vm.kept.direct = vm.kept.idle\n" },
  { file: "es_promises.blood", after: "    if vm.heap.promises[idx].state != .Pending { return }\n    vm.heap.promises[idx].state = .Rejected\n", add: "    open_unheard(mut vm, pid)\n" },
  // Built-ins that fill new arrays and objects made a description object for every item.
  { file: "es_proxy_meta.blood", after: "priv fn create_data_property_or_throw(\n    mut vm: Vm,\n    target: Value,\n    key: Value,\n    val: Value,\n) -> () needs { HostBridge } fails { ExecError } {\n", add: "    if open_quick_create(mut vm, target, key, val) { return }\n" },
  // Local time, reading dates, and the names of time zones: runtime/repair.blood.
  { file: "es_stdlib.blood", after: "        vm_date_now_ms(vm)\n    } else if args.len() >= 2 {\n", cut: "        date_utc_from_args(mut vm, args)?\n", add: "        open_to_utc(mut vm, date_utc_from_args(mut vm, args)?)\n" },
  { file: "es_stdlib.blood", after: "            .Str(sid) => ", cut: "parse_date_string_ms(vm.heap.get_str(sid))\n", add: "open_read_date(mut vm, vm.heap.get_str(sid))\n" },
  { file: "es_stdlib.blood", after: "                        ", cut: "parse_date_string_ms(vm.heap.get_str(psid))\n", add: "open_read_date(mut vm, vm.heap.get_str(psid))\n" },
  { file: "es_date_core.blood", after: "                .Str(sid) => ", cut: "parse_date_string_ms_ext(vm.heap.get_str(sid))\n", add: "open_read_date(mut vm, vm.heap.get_str(sid))\n" },
  { file: "vm_natives.blood", after: "            if args.is_empty() { return .Number(std.f64.NAN) }\n", cut: "            .Number(parse_date_string_ms_ext(to_string_vm(mut vm, args[0])?))\n", add: "            let text = to_string_vm(mut vm, args[0])?\n            .Number(open_read_date(mut vm, text))\n" },
  { file: "vm_natives.blood", after: "        NAT_DATE_CTOR => ", cut: ".Str(vm.heap.alloc_str(format_date_iso_ms(vm_date_now_ms(vm)) ?? \"Invalid Date\"))\n", add: "{\n            let now = construct_date(mut vm, [])?\n            let show = get_member(mut vm, now, \"toString\")?\n            invoke_value(mut vm, show, now, [])?\n        }\n" },
  { file: "es_intl_dtf.blood", after: "priv fn dtf_format_tz_name(tz: str, off_min: i64, style: str) -> str {\n", add: "    if open_zone_name(tz, off_min, style) is .Some(name) { return name }\n" },
  { file: "es_intl_dtf.blood", after: "    if !has_time && eff.tz_name.is_empty() { return }\n    if !parts.is_empty() { parts.push((\"literal\", ", cut: "\", \")) }\n", add: "if eff.lang == \"en\" && (eff.date_style == \"full\" || eff.date_style == \"long\") { \" at \" } else { \", \" })) }\n" },
  // Digits after the point in `(0.5).toString(2)`; tiny numbers in `Math.acos`.
  { file: "es_builtins_prim_err.blood", after: "        return .Str(vm.heap.alloc_str(", cut: "format_int_radix(num_val, radix)", add: "open_radix(num_val, radix)" },
  { file: "es_fdlibm.blood", after: "    if x == -1.0 { return FD_PI_HI }\n", cut: "    if ax < FD_TWO_M27 { return FD_PIO2_HI }\n", add: "" },
  // The order of words.
  { file: "es_intl_collator_seg.blood", after: "        let cmp = ", cut: "col_compare_strings_ex(a_s, b_s, cfg)", add: "open_collate(mut vm, a_s, b_s, cfg)" },
  { file: "es_intl_collator_seg.blood", after: "    let cmp = ", cut: "col_compare_strings_ex(s, that, cfg)", add: "open_collate(mut vm, s, that, cfg)" },
  { file: "es_intl_collator_seg.blood", after: "priv fn intl_str_locale_compare(\n    mut vm: Vm,\n    s: str,\n    args: Vec<Value>,\n) -> Value needs { HostBridge } fails { ExecError } {\n", add: "    if args.len() == 1 && args[0] is .Str(other) { return open_compare_words(mut vm, s, vm.heap.get_str(other)) }\n" },
  // Ignoring case outside ASCII.
  { file: "es_regexp_bt.blood", after: "    if cp >= 65u32 && cp <= 90u32 { return cp + 32u32 }\n", add: "    if cp >= 128 { return open_fold(cp) }\n" },
  { file: "es_regexp_bt.blood", after: "priv fn bt_match_class_cp(cp: u32, negated: bool, ranges: Vec<(u32, u32)>, escapes: Vec<u8>, ignore_case: bool, unicode_ic: bool) -> bool {\n", add: "    if ignore_case && cp >= 128 { return open_class_has(cp, ranges, escapes, unicode_ic) != negated }\n" },
  // `"😀".split("")` gives two halves.
  { file: "es_string_proto.blood", after: "    if sep.is_empty() {\n", add: "        for u in utf16_units_of_str(s_split) {\n            if limit is .Some(lim) && items.len() >= lim { break }\n            items.push(.Str(vm.heap.alloc_str(str_from_utf16_units([u]))))\n        }\n        return .Array(vm.heap.alloc_array_with(move items))\n    }\n    if false {\n" },
  { file: "es_stdlib.blood", after: "priv fn resolve_export(vm: Vm, mod_id: u32, export_name: str) -> Option<ResolvedExport> {\n", add: "    if open_export(vm, mod_id, export_name) is .Some(r) { return .Some(r) }\n" },
  { file: "es_objects.blood", after: "        return (.Undefined, true)\n    }\n\n    let chunk_id = vm.heap.generators[idx].chunk_id\n",
    add: "    if chunk_id == TRANSLATED && !(state == .SuspendedStart && (is_throw || is_return)) { return open_generator_step(mut vm, gid, sent, is_throw, is_return)? }\n" },
  { file: "es_objects.blood", after: "    if idx >= vm.heap.generators.len() || !vm.heap.generators[idx].alive { return }\n    let chunk_id = vm.heap.generators[idx].chunk_id\n",
    add: "    if chunk_id == TRANSLATED { return open_async_generator_step(mut vm, gid, sent_opt ?? .Undefined, is_throw, is_return)? }\n" },
  { file: "es_objects.blood", after: "    let mode = vm.heap.generators[idx].await_mode\n",
    add: "    if mode == 3u8 { return open_async_step(mut vm, gid, val, is_reject)? }\n" },
];
/** Adds text after a place in the engine's code, instead of what `cut` says stands there. */
function change(text: string, after: string, cut: string, add: string, file: string): string {
  if (text.split(after + cut).length !== 2) throw new Error(`The engine's ${file} isn't the version ts2blood knows: ${after}${cut}`);
  return text.replace(after + cut, () => after + add);
}
/** Leaves unchanged files alone, so Blood doesn't rebuild them. */
function put(path: string, text: string): void { if (!existsSync(path) || readFileSync(path, "utf8") !== text) writeFileSync(path, text); }
