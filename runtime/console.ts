// Prints values the way Node does. ts2blood translates this file too, and runs it before every program.
// The layout rules follow Node's util.inspect (MIT licence, https://github.com/nodejs/node).
interface Host {
  write(fd: number, text: string): void;
  now(): number;
  sleep(ms: number): void;
  /** Sets the function that runs the next timer. It returns false when none is left. */
  loop(tick: () => boolean): void;
  /** Sets the function that carries out `import(...)`. */
  importer(run: (id: number, name: string, options: any) => Promise<unknown>): void;
  /** The files to run for a file, in order; running one of them; and its namespace object. */
  order(id: number): number[];
  evaluate(id: number): unknown;
  namespace(id: number): unknown;
  /** Sets the function that prints an error nothing caught. */
  uncaught(show: (e: unknown) => void): void;
  /** What the engine calls this value: "class", "Promise", "Proxy", ... */
  kind(v: unknown): string;
  /** How far local time is ahead at a moment, in milliseconds; with `local` the moment is a local time. What the zone is called then. */
  offset(ms: number, local?: boolean): number;
  zone(ms: number): string;
  /** For a promise [state, value], for a proxy [target]. */
  inside(v: unknown): unknown[];
}
declare const __ts2blood: Host;
export const host = __ts2blood;
delete (globalThis as any).__ts2blood;

interface Ctx { seen: unknown[]; circular: Map<unknown, number> | null; indent: number; depth: number; level: number; compact: number }
const breakLength = 80, maxItems = 100, maxText = 10000;
const custom = Symbol.for("nodejs.util.inspect.custom");

function inspect(v: unknown, depth: number = 2, compact: number = 3): string {
  return formatValue({ seen: [], circular: null, indent: 0, depth, level: 0, compact }, v, 0);
}

function quote(s: string): string {
  let q = "'";
  if (s.includes("'")) { if (!s.includes('"')) q = '"'; else if (!s.includes("`") && !s.includes("${")) q = "`"; }
  let out = q;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i), ch = s[i];
    if (ch === q || ch === "\\") out += "\\" + ch;
    else if (c === 10) out += "\\n";
    else if (c === 9) out += "\\t";
    else if (c === 13) out += "\\r";
    else if (c === 8) out += "\\b";
    else if (c === 12) out += "\\f";
    else if (c === 11) out += "\\v";
    else if (c < 32 || (c >= 127 && c <= 159)) out += "\\x" + (c < 16 ? "0" : "") + c.toString(16).toUpperCase();
    else if (c >= 0xd800 && c <= 0xdfff) {
      const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
      if (c < 0xdc00 && next >= 0xdc00 && next <= 0xdfff) { out += ch + s[i + 1]; i++; }
      else out += "\\u" + c.toString(16);
    } else out += ch;
  }
  return out + q;
}

function primitive(ctx: Ctx, v: unknown): string {
  if (typeof v === "string") {
    let s = v, tail = "";
    if (s.length > maxText) { const more = s.length - maxText; s = s.slice(0, maxText); tail = `... ${more} more character${more > 1 ? "s" : ""}`; }
    if (s.length > 16 && s.length > breakLength - ctx.indent - 4 && s.includes("\n")) {
      const lines: string[] = [];
      let from = 0;
      for (let at = s.indexOf("\n"); at >= 0; at = s.indexOf("\n", from)) { lines.push(s.slice(from, at + 1)); from = at + 1; }
      if (from < s.length) lines.push(s.slice(from));
      return lines.map(quote).join(` +\n${" ".repeat(ctx.indent + 2)}`) + tail;
    }
    return quote(s) + tail;
  }
  if (typeof v === "number") return Object.is(v, -0) ? "-0" : `${v}`;
  if (typeof v === "bigint") return `${v}n`;
  return String(v);
}

function isInstance(v: object, f: Function): boolean { try { return v instanceof f; } catch { return false; } }

function constructorName(ctx: Ctx, v: object, recurse: number): string | null {
  let first: object | null | undefined;
  for (let o: object | null = v; o;) {
    const d = Object.getOwnPropertyDescriptor(o, "constructor");
    if (d !== undefined && typeof d.value === "function" && d.value.name !== "" && isInstance(v, d.value)) return String(d.value.name);
    o = Object.getPrototypeOf(o);
    if (first === undefined) first = o;
  }
  if (first === null || first === undefined) return null;
  const own = typeof v === "function" ? "Function" : Array.isArray(v) ? "Array" : "Object";
  if (recurse > ctx.depth) return `${own} <Complex prototype>`;
  const up = constructorName(ctx, first, recurse + 1);
  return up === null ? `${own} <${inspect(first, -1)}>` : `${own} <${up}>`;
}

function prefix(name: string | null, tag: string, fallback: string, size: string = ""): string {
  if (name === null) return tag !== "" && fallback !== tag ? `[${fallback}${size}: null prototype] [${tag}] ` : `[${fallback}${size}: null prototype] `;
  return tag !== "" && name !== tag ? `${name}${size} [${tag}] ` : `${name}${size} `;
}

function formatValue(ctx: Ctx, value: unknown, recurse: number): string {
  if ((typeof value !== "object" && typeof value !== "function") || value === null) return primitive(ctx, value);
  let v: any = value;
  while (host.kind(v) === "Proxy") {
    v = host.inside(v)[0];
    if (v === null) return "<Revoked Proxy>";
  }
  const own = v[custom];
  if (typeof own === "function") {
    const r = own.call(value, ctx.depth - recurse, { depth: ctx.depth - recurse }, inspect);
    if (r !== value) return typeof r !== "object" ? `${r}` : formatValue(ctx, r, recurse).replaceAll("\n", `\n${" ".repeat(ctx.indent)}`);
  }
  if (ctx.seen.includes(v)) {
    ctx.circular ??= new Map();
    let n = ctx.circular.get(v);
    if (n === undefined) { n = ctx.circular.size + 1; ctx.circular.set(v, n); }
    return `[Circular *${n}]`;
  }
  return formatObject(ctx, v, recurse);
}

const plainKey = /^[a-zA-Z_][a-zA-Z_0-9]*$/;
const more = (n: number): string => `... ${n} more item${n > 1 ? "s" : ""}`;
const isIndex = (k: string): boolean => /^(0|[1-9][0-9]*)$/.test(k) && Number(k) < 4294967295;

function formatObject(ctx: Ctx, v: any, recurse: number): string {
  const name = constructorName(ctx, v, recurse);
  let kind = host.kind(v);
  if (kind === "Object" && v instanceof Date) kind = "Date";
  let tag = v[Symbol.toStringTag];
  if (typeof tag !== "string" || (tag !== "" && Object.prototype.propertyIsEnumerable.call(v, Symbol.toStringTag))) tag = "";
  const symbols = Object.getOwnPropertySymbols(v).filter((s) => Object.prototype.propertyIsEnumerable.call(v, s));
  let keys: (string | symbol)[] = [...(kind === "Module" ? Object.getOwnPropertyNames(v) : Object.keys(v)), ...symbols];
  let base = "", open = "{", close = "}", isList = false;
  let items: (() => string[]) | null = null;
  const nested = (x: unknown): string => formatValue(ctx, x, recurse);

  if (Array.isArray(v) || kind === "TypedArray") {
    keys = keys.filter((k) => typeof k === "symbol" || !isIndex(k));
    const p = kind === "TypedArray" ? prefix(name, tag, tag, `(${v.length})`) : name !== "Array" || tag !== "" ? prefix(name, tag, "Array", `(${v.length})`) : "";
    open = `${p}[`; close = "]"; isList = true;
    if (v.length === 0 && keys.length === 0) return `${open}]`;
    items = () => listItems(ctx, v, recurse);
  } else if (kind === "Set") {
    const p = prefix(name, tag, "Set", `(${v.size})`);
    if (v.size === 0 && keys.length === 0) return `${p}{}`;
    open = `${p}{`;
    items = () => limited([...Set.prototype.values.call(v)], nested, ctx);
  } else if (kind === "Map") {
    const p = prefix(name, tag, "Map", `(${v.size})`);
    if (v.size === 0 && keys.length === 0) return `${p}{}`;
    open = `${p}{`;
    items = () => limited([...Map.prototype.entries.call(v)], ([k, x]: any) => `${nested(k)} => ${nested(x)}`, ctx);
  } else if (kind === "Module") {
    open = "[Module: null prototype] {";
    if (recurse > ctx.depth) return "[Object: null prototype]";
    items = () => {
      const out: string[] = [];
      for (const k of keys) try { out.push(property(ctx, v, recurse, k, false)); } catch { out.push(`${plainKey.test(String(k)) ? String(k) : quote(String(k))}: <uninitialized>`); }
      keys = [];
      return out;
    };
  } else if (kind === "Arguments") {
    open = "[Arguments] {";
    if (keys.length === 0) return `${open}}`;
  } else if (typeof v === "function") {
    base = functionBase(v, kind, name, tag);
    if (keys.length === 0) return base;
  } else if (kind === "RegExp") {
    base = RegExp.prototype.toString.call(v);
    const p = prefix(name, tag, "RegExp");
    if (p !== "RegExp ") base = p + base;
    if (keys.length === 0) return base;
  } else if (kind === "Date") {
    base = Number.isNaN(Date.prototype.getTime.call(v)) ? "Invalid Date" : Date.prototype.toISOString.call(v);
    const p = prefix(name, tag, "Date");
    if (p !== "Date ") base = p + base;
    if (keys.length === 0) return base;
  } else if (kind === "Error") {
    base = errorBase(ctx, v, name, keys);
    keys = keys.filter((k) => !((k === "name" || k === "message" || k === "stack") && base.includes(String(v[k]))));
    if (Object.hasOwn(v, "cause") && !keys.includes("cause")) keys.push("cause");
    if (Array.isArray(v.errors) && Object.hasOwn(v, "errors") && !keys.includes("errors")) keys.push("errors");
    if (keys.length === 0) return base;
  } else if (kind === "Promise") {
    open = `${prefix(name, tag, "Promise")}{`;
    items = () => {
      const [state, x] = host.inside(v);
      if (state === "pending") return ["<pending>"];
      ctx.indent += 2;
      const s = nested(x);
      ctx.indent -= 2;
      return [state === "rejected" ? `<rejected> ${s}` : s];
    };
  } else if (kind === "WeakMap" || kind === "WeakSet") {
    open = `${prefix(name, tag, kind)}{`;
    items = () => ["<items unknown>"];
  } else if (kind === "ArrayBuffer") {
    open = `${prefix(name, tag, "ArrayBuffer")}{`;
    items = () => {
      const bytes = [...new Uint8Array(v)], shown = bytes.slice(0, 50).map((b) => (b < 16 ? "0" : "") + b.toString(16)).join(" ");
      return [`[Uint8Contents]: <${shown}${bytes.length > 50 ? ` ... ${bytes.length - 50} more byte${bytes.length > 51 ? "s" : ""}` : ""}>`, `byteLength: ${v.byteLength}`];
    };
  } else if (kind === "Number" || kind === "String" || kind === "Boolean" || kind === "BigInt" || kind === "Symbol") {
    if (kind === "String") keys = keys.filter((k) => typeof k === "symbol" || !isIndex(k));
    base = `[${kind}`;
    if (name !== kind) base += name === null ? " (null prototype)" : ` (${name})`;
    base += `: ${primitive({ ...ctx, indent: 0 }, v.valueOf())}]`;
    if (tag !== "" && tag !== name) base += ` [${tag}]`;
    if (keys.length === 0) return base;
  } else {
    if (keys.length === 0) return name === "Object" && tag === "" ? "{}" : `${prefix(name, tag, "Object")}{}`;
    if (name !== "Object" || tag !== "") open = `${prefix(name, tag, "Object")}{`;
  }

  if (recurse > ctx.depth) return `[${prefix(name, tag, Array.isArray(v) ? "Array" : "Object").slice(0, -1)}]`;
  recurse += 1;
  ctx.seen.push(v);
  ctx.level = recurse;
  const out = items ? items() : [];
  for (const k of keys) out.push(property(ctx, v, recurse, k, false));
  if (ctx.circular !== null) {
    const n = ctx.circular.get(v);
    if (n !== undefined) base = base === "" ? `<ref *${n}>` : `<ref *${n}> ${base}`;
  }
  ctx.seen.pop();
  return layout(ctx, out, base, open, close, isList, recurse, v);
}

function limited(all: unknown[], show: (x: unknown) => string, ctx: Ctx): string[] {
  ctx.indent += 2;
  const out = all.slice(0, maxItems).map((x) => show(x));
  ctx.indent -= 2;
  if (all.length > maxItems) out.push(more(all.length - maxItems));
  return out;
}

function listItems(ctx: Ctx, v: any, recurse: number): string[] {
  const out: string[] = [], n = v.length;
  let i = 0;
  while (i < n && out.length < maxItems) {
    if (Object.hasOwn(v, i)) { out.push(property(ctx, v, recurse, String(i), true)); i++; continue; }
    const from = i;
    while (i < n && !Object.hasOwn(v, i)) i++;
    out.push(`<${i - from} empty item${i - from > 1 ? "s" : ""}>`);
  }
  if (i < n) out.push(more(n - i));
  return out;
}

function property(ctx: Ctx, o: any, recurse: number, k: string | symbol, onlyValue: boolean): string {
  const d = Object.getOwnPropertyDescriptor(o, k) ?? { value: o[k], enumerable: true };
  let s: string;
  if (d.value !== undefined) {
    ctx.indent += 2;
    s = formatValue(ctx, d.value, recurse);
    ctx.indent -= 2;
  } else if (d.get !== undefined) s = d.set !== undefined ? "[Getter/Setter]" : "[Getter]";
  else s = d.set !== undefined ? "[Setter]" : "undefined";
  if (onlyValue) return s;
  const label = typeof k === "symbol" ? `[${String(k)}]` : k === "__proto__" ? "['__proto__']" : plainKey.test(k) ? k : quote(k);
  return `${d.enumerable === false ? `[${String(k)}]` : label}: ${s}`;
}

function functionBase(f: Function, kind: string, name: string | null, tag: string): string {
  if (kind === "class") {
    let s = `[class ${Object.hasOwn(f, "name") && f.name !== "" ? f.name : "(anonymous)"}`;
    if (name !== "Function" && name !== null) s += ` [${name}]`;
    if (tag !== "" && name !== tag) s += ` [${tag}]`;
    if (name !== null) { const up = Object.getPrototypeOf(f).name; if (up) s += ` extends ${up}`; } else s += " extends [null prototype]";
    return s + "]";
  }
  let s = `[${kind}`;
  if (name === null) s += " (null prototype)";
  s += f.name === "" ? " (anonymous)]" : `: ${String(f.name)}]`;
  if (name !== kind && name !== null) s += ` ${name}`;
  if (tag !== "" && name !== tag) s += ` [${tag}]`;
  return s;
}

function errorBase(ctx: Ctx, e: any, name: string | null, keys: (string | symbol)[]): string {
  let stack: string = e.stack ? String(e.stack) : Error.prototype.toString.call(e);
  const own = e.name != null ? String(e.name) : "Error", n = own.length;
  if (name !== null && own.endsWith("Error") && stack.startsWith(own) && (stack.length === n || stack[n] === ":" || stack[n] === "\n")
    && name !== own && !stack.includes(name))
    stack = name.includes(own) ? `${name}${stack.slice(n)}` : `${name} [${own}]${stack.slice(n)}`;
  const at = e.message ? Math.max(stack.indexOf(e.message), 0) : 0;
  if (stack.indexOf("\n    at", at) < 0) stack = `[${stack}]`;
  if (ctx.indent !== 0) stack = stack.replaceAll("\n", `\n${" ".repeat(ctx.indent)}`);
  return stack;
}

function layout(ctx: Ctx, out: string[], base: string, open: string, close: string, isList: boolean, recurse: number, v: any): string {
  const count = out.length;
  if (isList && count > 6) out = columns(ctx, out, v);
  const lead = base ? `${base} ` : "";
  if (ctx.level - recurse < ctx.compact && count === out.length) {
    let total = out.length + (out.length + ctx.indent + open.length + base.length + 10);
    for (const s of out) total += s.length;
    if (total <= breakLength && !base.includes("\n")) {
      const line = out.join(", ");
      if (!line.includes("\n")) return `${lead}${open} ${line} ${close}`;
    }
  }
  const nl = `\n${" ".repeat(ctx.indent)}`;
  return `${lead}${open}${nl}  ${out.join(`,${nl}  `)}${nl}${close}`;
}

/** Puts the items of a long array in columns. */
function columns(ctx: Ctx, out: string[], v: any): string[] {
  let total = 0, longest = 0;
  const hasMore = v.length > maxItems, n = hasMore ? out.length - 1 : out.length;
  const lengths: number[] = [];
  for (let i = 0; i < n; i++) { lengths.push(out[i].length); total += out[i].length + 2; if (out[i].length > longest) longest = out[i].length; }
  const widest = longest + 2;
  if (!(widest * 3 + ctx.indent < breakLength && (total / widest > 5 || longest <= 6))) return out;
  const biased = Math.max(widest - 3 - Math.sqrt(widest - total / out.length), 1);
  const across = Math.min(Math.round(Math.sqrt(2.5 * biased * n) / biased), Math.floor((breakLength - ctx.indent) / widest), ctx.compact * 4, 15);
  if (across <= 1) return out;
  const widths: number[] = [];
  for (let i = 0; i < across; i++) {
    let w = 0;
    for (let j = i; j < n; j += across) if (lengths[j] > w) w = lengths[j];
    widths.push(w + 2);
  }
  let toLeft = false;
  for (let i = 0; i < out.length; i++) if (typeof v[i] !== "number" && typeof v[i] !== "bigint") { toLeft = true; break; }
  const rows: string[] = [];
  for (let i = 0; i < n; i += across) {
    const end = Math.min(i + across, n);
    let row = "", j = i;
    for (; j < end - 1; j++) row += toLeft ? `${out[j]}, `.padEnd(widths[j - i], " ") : `${out[j]}, `.padStart(widths[j - i], " ");
    row += toLeft ? out[j] : out[j].padStart(widths[j - i] - 2, " ");
    rows.push(row);
  }
  if (hasMore) rows.push(out[n]);
  return rows;
}

function number(v: unknown): string { const n = Number(v); return Object.is(n, -0) ? "-0" : String(n); }

function format(args: unknown[]): string {
  if (args.length === 1 && typeof args[0] === "string") return args[0];
  let out = "", from = 0;
  const first = args[0];
  if (typeof first === "string" && args.length > 1) {
    let next = 1, last = 0;
    for (let i = 0; i < first.length - 1; i++) {
      if (first[i] !== "%") continue;
      const c = first[i + 1], v = args[next];
      let s: string | null = null;
      if (c === "%") { out += first.slice(last, i) + "%"; last = i + 2; i++; continue; }
      if (next >= args.length) continue;
      if (c === "s") s = typeof v === "number" ? number(v) : typeof v === "bigint" ? `${v}n`
        : typeof v !== "object" || v === null || hasOwnText(v) ? String(v) : inspect(v, 0);
      else if (c === "d") s = typeof v === "bigint" ? `${v}n` : typeof v === "symbol" ? "NaN" : number(v);
      else if (c === "i") s = typeof v === "bigint" ? `${v}n` : typeof v === "symbol" ? "NaN" : number(Number.parseInt(v as string));
      else if (c === "f") s = typeof v === "symbol" ? "NaN" : number(Number.parseFloat(v as string));
      else if (c === "j") s = String(JSON.stringify(v));
      else if (c === "o") s = inspect(v, 4);
      else if (c === "O") s = inspect(v);
      else if (c === "c") s = "";
      if (s === null) continue;
      out += first.slice(last, i) + s;
      last = i + 2; i++; next++;
    }
    out += first.slice(last);
    from = next;
    if (from < args.length) out += " ";
  }
  for (let i = from; i < args.length; i++) out += (i > from ? " " : "") + (typeof args[i] === "string" ? args[i] : inspect(args[i]));
  return out;
}
/** True when the object, or a class of the program, defines how it turns into text. */
function hasOwnText(v: any): boolean {
  if (host.kind(v) === "Error" || host.kind(v) === "Date") return true;
  if (typeof v.toString !== "function") return false;
  if (Object.hasOwn(v, "toString")) return true;
  for (let o = Object.getPrototypeOf(v); o; o = Object.getPrototypeOf(o))
    if (Object.hasOwn(o, "toString")) return !["Object", "Array", "Map", "Set", "Promise", "RegExp"].includes(o.constructor?.name);
  return false;
}

let margin = "";
const counts = new Map<string, number>(), started = new Map<string, number>();
function print(fd: number, args: unknown[]): void {
  let s = format(args);
  if (margin !== "") s = margin + s.replaceAll("\n", `\n${margin}`);
  host.write(fd, s + "\n");
}
Object.assign(console, {
  log(...args: unknown[]) { print(1, args); },
  info(...args: unknown[]) { print(1, args); },
  debug(...args: unknown[]) { print(1, args); },
  error(...args: unknown[]) { print(2, args); },
  warn(...args: unknown[]) { print(2, args); },
  dir(v: unknown, options?: { depth?: number | null }) { print(1, [inspect(v, options?.depth === null ? Infinity : options?.depth ?? 2)]); },
  assert(ok: unknown, ...args: unknown[]) {
    if (ok) return;
    if (typeof args[0] === "string") args[0] = `Assertion failed: ${args[0]}`; else args.unshift("Assertion failed");
    print(2, args);
  },
  group(...args: unknown[]) { if (args.length > 0) print(1, args); margin += "  "; },
  groupEnd() { margin = margin.slice(2); },
  count(label: string = "default") { const n = (counts.get(label) ?? 0) + 1; counts.set(label, n); print(1, [`${label}: ${n}`]); },
  countReset(label: string = "default") { counts.delete(label); },
  time(label: string = "default") { started.set(label, Date.now()); },
  timeEnd(label: string = "default") { const t = started.get(label); if (t !== undefined) { print(1, [`${label}: ${Date.now() - t}ms`]); started.delete(label); } },
});

host.uncaught((e) => { host.write(2, `Uncaught ${host.kind(e) === "Error" ? String(e) + "\n" : ""}${inspect(e)}\n`); });

host.importer(async (id, name, options) => {
  const isObject = (v: unknown): boolean => typeof v === "function" || (typeof v === "object" && v !== null);
  if (options !== undefined) {
    if (!isObject(options)) throw new TypeError("The second argument of import() must be an object");
    const attributes = options.with;
    if (attributes !== undefined) {
      if (!isObject(attributes)) throw new TypeError("The 'with' option must be an object");
      const all = Object.entries(attributes);
      for (const [key, v] of all) if (typeof v !== "string") throw new TypeError(`Import attribute value for "${key}" must be a string`);
      for (const [key, v] of all) {
        if (key !== "type" || v !== "json") throw new TypeError(`Import attribute "${key}" with value "${v}" is not supported`);
        if (!name.endsWith(".json")) throw new TypeError(`Module "${name}" is not of type "json"`);
      }
    }
  }
  await null;
  if (id < 0) throw Object.assign(new Error(`Cannot find package '${name}'`), { code: "ERR_MODULE_NOT_FOUND" });
  for (const n of host.order(id)) await host.evaluate(n);
  return host.namespace(id);
});

// ---- timers ----

interface Timer { id: number; at: number; every: number; run: (...args: any[]) => void; args: unknown[] }
const timers = new Map<number, Timer>();
let lastTimer = 0;
function addTimer(run: any, delay: any, args: unknown[], repeats: boolean): number {
  if (typeof run !== "function") throw new TypeError(`The "callback" argument must be of type function. Received ${inspect(run)}`);
  let ms = Number(delay);
  if (!(ms >= 1 && ms <= 2147483647)) ms = 1;
  ms = Math.trunc(ms);
  const id = ++lastTimer;
  timers.set(id, { id, at: host.now() + ms, every: repeats ? ms : 0, run, args });
  return id;
}
host.loop(() => {
  let next: Timer | null = null;
  for (const t of timers.values()) if (next === null || t.at < next.at) next = t;
  if (next === null) return false;
  const wait = next.at - host.now();
  if (wait > 0) host.sleep(Math.ceil(wait));
  if (next.every > 0) next.at = host.now() + next.every; else timers.delete(next.id);
  next.run(...next.args);
  return true;
});
Object.assign(globalThis, {
  setTimeout(run: unknown, delay?: unknown, ...args: unknown[]) { return addTimer(run, delay, args, false); },
  setInterval(run: unknown, delay?: unknown, ...args: unknown[]) { return addTimer(run, delay, args, true); },
  setImmediate(run: unknown, ...args: unknown[]) { return addTimer(run, 0, args, false); },
  clearTimeout(id: any) { timers.delete(Number(id)); },
  clearInterval(id: any) { timers.delete(Number(id)); },
  clearImmediate(id: any) { timers.delete(Number(id)); },
});
const origin = host.now();
Object.defineProperty(globalThis, "performance", { value: { now: () => host.now() - origin, timeOrigin: Date.now() }, writable: true, configurable: true, enumerable: true });
