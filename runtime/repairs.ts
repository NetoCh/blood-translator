// Built-ins the engine gets wrong, written again. tests/cases/builtins.ts compares them with Node.
import { pairs, singles, loose, classes } from "./normal.js";
import { host } from "./console.js";

let taken: Map<number, number[]> | null = null, together: Map<string, number>, wide: Map<number, number[]>, order: Map<number, number>;
function* entries(list: string): Generator<[number, number[]]> {
  let c = 0;
  for (const e of list.split(",")) {
    const [step, ...rest] = e.split(" ").map((n) => parseInt(n, 36));
    c += step;
    yield [c, rest];
  }
}
function prepare(): Map<number, number[]> {
  const t = new Map<number, number[]>();
  together = new Map();
  for (const [c, two] of entries(pairs)) { t.set(c, two); together.set(two.join(), c); }
  for (const [c, list] of entries(singles)) t.set(c, list);
  wide = new Map(entries(loose));
  order = new Map();
  for (const [c, [k]] of entries(classes)) order.set(c, k);
  return t;
}

function apart(c: number, compat: boolean, out: number[]): void {
  if (c >= 0xac00 && c <= 0xd7a3) { // Korean syllables follow a rule instead of a table
    const n = c - 0xac00, tail = n % 28;
    out.push(0x1100 + Math.floor(n / 588), 0x1161 + Math.floor((n % 588) / 28));
    if (tail) out.push(0x11a7 + tail);
    return;
  }
  const all = compat ? wide.get(c) : undefined;
  if (all) { out.push(...all); return; }
  const parts = taken!.get(c);
  if (!parts) { out.push(c); return; }
  for (const p of parts) apart(p, compat, out);
}

function normalize(this: unknown, form?: unknown): string {
  if (this === null || this === undefined) throw new TypeError("String.prototype.normalize called on null or undefined");
  const s = String(this), f = form === undefined ? "NFC" : String(form);
  if (f !== "NFC" && f !== "NFD" && f !== "NFKC" && f !== "NFKD") throw new RangeError("The normalization form should be one of NFC, NFD, NFKC, NFKD.");
  if (/^[\0-\x7f]*$/.test(s) || (f === "NFC" && /^[\0-\u02ff]*$/.test(s))) return s;
  taken ??= prepare();
  const list: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const c = s.codePointAt(i)!;
    if (c > 0xffff) i++;
    apart(c, f.length === 4, list);
  }
  // Marks are put in the order of their class; marks of one class stay as they were.
  const rank = list.map((c) => c < 0x300 ? 0 : order.get(c) ?? 0);
  for (let i = 1; i < list.length; i++)
    for (let j = i; j > 0 && rank[j] > 0 && rank[j - 1] > rank[j]; j--) {
      [list[j], list[j - 1]] = [list[j - 1], list[j]];
      [rank[j], rank[j - 1]] = [rank[j - 1], rank[j]];
    }
  return text(f === "NFC" || f === "NFKC" ? compose(list, rank) : list);
}

function compose(list: number[], rank: number[]): number[] {
  const out: number[] = [];
  let start = -1, last = 0; // where the letter is that marks may join, and the class of what came after it
  for (let i = 0; i < list.length; i++) {
    const c = list[i], k = rank[i];
    if (start >= 0 && (start === out.length - 1 || last < k)) {
      const a = out[start];
      let one: number | undefined;
      if (a >= 0x1100 && a <= 0x1112 && c >= 0x1161 && c <= 0x1175) one = 0xac00 + ((a - 0x1100) * 21 + (c - 0x1161)) * 28;
      else if (a >= 0xac00 && a <= 0xd7a3 && (a - 0xac00) % 28 === 0 && c > 0x11a7 && c <= 0x11c2) one = a + c - 0x11a7;
      else one = together.get(`${a},${c}`);
      if (one !== undefined) { out[start] = one; continue; }
    }
    if (k === 0) start = out.length;
    last = k;
    out.push(c);
  }
  return out;
}

function text(list: number[]): string {
  let s = "";
  for (const c of list) s += String.fromCodePoint(c);
  return s;
}

Object.defineProperty(normalize, "length", { value: 0 });
Object.defineProperty(String.prototype, "normalize", { value: normalize, writable: true, configurable: true, enumerable: false });

// Dates in local time. The engine only knows UTC, so the work is done on a date shifted by the zone's offset.
const dates = Date.prototype as any, timeOf = dates.getTime, setTime = dates.setTime;
const local = (d: unknown): Date => { const t = timeOf.call(d); return new Date(t + host.offset(t)); };
const replace = (name: string, f: (...args: any[]) => unknown, length: number): void => {
  Object.defineProperty(f, "name", { value: name, configurable: true });
  Object.defineProperty(f, "length", { value: length, configurable: true });
  Object.defineProperty(dates, name, { value: f, writable: true, configurable: true, enumerable: false });
};
for (const part of ["FullYear", "Month", "Date", "Day", "Hours", "Minutes", "Seconds", "Milliseconds"]) {
  const get = dates["getUTC" + part], set = dates["setUTC" + part];
  replace("get" + part, { f(this: unknown) { return get.call(local(this)); } }.f, 0);
  if (set) replace("set" + part, { f(this: unknown, ...args: unknown[]) {
    const was = timeOf.call(this), d = local(this), t = set.apply(d, args);
    if (was !== was && part !== "FullYear") return was; // working out the arguments may have given this date a time
    return setTime.call(this, t - host.offset(t, true));
  } }.f, set.length);
}
replace("getTimezoneOffset", { f(this: unknown) { const t = timeOf.call(this); return t !== t ? t : 0 - Math.trunc(host.offset(t) / 60000); } }.f, 0);
replace("getYear", { f(this: unknown) { return dates.getUTCFullYear.call(local(this)) - 1900; } }.f, 0);

const two = (n: number): string => (n < 10 ? "0" : "") + n;
function dayText(d: Date): string {
  const y = d.getUTCFullYear(), year = String(Math.abs(y)).padStart(4, "0");
  return `${"SunMonTueWedThuFriSat".substr(d.getUTCDay() * 3, 3)} ${"JanFebMarAprMayJunJulAugSepOctNovDec".substr(d.getUTCMonth() * 3, 3)} ${two(d.getUTCDate())} ${y < 0 ? "-" : ""}${year}`;
}
function timeText(d: Date, t: number): string {
  const away = Math.trunc(host.offset(t) / 60000), size = Math.abs(away);
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} GMT${away < 0 ? "-" : "+"}${two(Math.floor(size / 60))}${two(size % 60)} (${host.zone(t)})`;
}
const shown = (name: string, show: (d: Date, t: number) => string): void =>
  replace(name, { f(this: unknown) { const t = timeOf.call(this); return t !== t ? "Invalid Date" : show(local(this), t); } }.f, 0);
shown("toString", (d, t) => `${dayText(d)} ${timeText(d, t)}`);
shown("toDateString", dayText);
shown("toTimeString", timeText);
