// Writes tables asked from the Node that runs this (its Unicode and language data):
// runtime/normal.ts, how letters are taken apart and put together, and runtime/tables.blood, the order of words and the names of time zones.
// Usage: node scripts/make-tables.mjs runtime
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
// One mark for every combining class. The class of any other mark follows from how Node orders the two.
const known = [[1, 820], [6, 94192], [7, 2364], [8, 12441], [9, 2381], [10, 1456], [11, 1457], [12, 1458], [13, 1459], [14, 1460], [15, 1461], [16, 1462], [17, 1463], [18, 1464], [19, 1465], [20, 1467], [21, 1468], [22, 1469], [23, 1471], [24, 1473], [25, 1474], [26, 64286], [27, 1611], [28, 1612], [29, 1613], [30, 1560], [31, 1561], [32, 1562], [33, 1617], [34, 1618], [35, 1648], [36, 1809], [84, 3157], [91, 3158], [103, 3640], [107, 3656], [118, 3768], [122, 3784], [129, 3953], [130, 3954], [132, 3956], [202, 801], [214, 7630], [216, 795], [218, 12330], [220, 790], [222, 1434], [224, 12334], [226, 119149], [228, 1454], [230, 768], [232, 789], [233, 860], [234, 861], [240, 837]];
const text = (...cps) => String.fromCodePoint(...cps), points = (s) => [...s].map((c) => c.codePointAt(0)), b36 = (n) => n.toString(36);
const swaps = (a, b) => text(0x61, a, b).normalize("NFD") === text(0x61, b, a);
const plain = [], other = [], compat = [], marks = [];
for (let c = 0xa0, last = [0, 0, 0, 0]; c <= 0x10ffff; c++) {
  if ((c >= 0xd800 && c <= 0xdfff) || (c >= 0xac00 && c <= 0xd7a3)) continue;
  const s = text(c), d = s.normalize("NFD"), k = s.normalize("NFKD");
  const add = (list, n, items) => { list.push([c - last[n], ...items].map(b36).join(" ")); last[n] = c; };
  if (d !== s) {
    const cps = points(d);
    if (cps.length > 1 && s.normalize("NFC") === s) {
      const first = points(text(...cps.slice(0, -1)).normalize("NFC"));
      if (first.length !== 1) throw new Error("not a pair: " + c.toString(16));
      add(plain, 0, [first[0], cps.at(-1)]);
    } else add(other, 1, cps);
  }
  if (k !== d) add(compat, 2, points(k));
  if (d === s) {
    // Class 0 never moves; any other mark moves around one of a different class.
    if (known.some(([, m]) => m !== c && (swaps(c, m) || swaps(m, c)))) {
      const same = known.find(([, m]) => m === c || (!swaps(c, m)));
      if (!same) throw new Error("unknown class: " + c.toString(16));
      add(marks, 3, [same[0]]);
    }
  }
}
writeFileSync(join(process.argv[2], "normal.ts"), `// Made by scripts/make-tables.mjs from Unicode ${process.versions.unicode}. Numbers are in base 36; the first of each entry is the distance to the entry before.
/** Letters that are put together from two others. */
export const pairs = "${plain.join(",")}";
/** Letters that are taken apart but never put together again. */
export const singles = "${other.join(",")}";
/** What only NFKC and NFKD take apart. */
export const loose = "${compat.join(",")}";
/** The order classes of marks. */
export const classes = "${marks.join(",")}";
`);
console.log(`${plain.length} pairs, ${other.length} singles, ${compat.length} loose, ${marks.length} marks`);

// The order of words: every character becomes one or more [letter, accent, variant]. All letters are compared first, then all accents, then all variants.
const by = (sensitivity) => { const c = new Intl.Collator("en", { sensitivity }).compare; return (a, b) => c(a, b); };
const letter = by("base"), accent = by("accent"), full = by("variant");
const ranges = [[0, 0x58f], [0x5d0, 0x5ea], [0x600, 0x6ff], [0x900, 0x97f], [0x10a0, 0x10ff], [0x1e00, 0x1fff], [0x2000, 0x24ff], [0x3000, 0x30ff], [0x3131, 0x318e], [0xfb00, 0xfb06], [0xff01, 0xff9f]];
const spelled = { "ß": "ss", "ẞ": "SS", "æ": "ae", "Æ": "AE", "œ": "oe", "Œ": "OE", "ŉ": "ʼn", "⓾": "10" };
for (let n = 11; n <= 20; n++) spelled[text(0x24eb + n - 11)] = String(n); // ⓫ to ⓴
const weights = new Map(), plainOnes = [], joined = [], signs = [], own = [];
const korean = (x) => x >= 0x1100 && x < 0x1200; // parts of Korean letters: their order is their number
for (const [from, to] of ranges) for (let c = from; c <= to; c++) {
  const s = text(c);
  // Compared after a letter, because the comparison treats an empty text specially.
  if (/\p{Cn}/u.test(s) || full("a" + s, "a") === 0) continue;
  const parts = [...s.normalize("NFD")];
  if (parts.length === 2 && letter(s, parts[0]) !== 0) { plainOnes.push(c); own.push([...points(parts.join("")), c]); } // й is a letter of its own, é isn't
  else if (parts.length > 1 || parts[0] !== s) joined.push([c, parts, 0]);
  else if (c >= 0x3131 && c <= 0x318e) joined.push([c, [...s.normalize("NFKD")], 1]);
  else if (letter("a" + s, "a") === 0) signs.push(c);
  else {
    const long = spelled[s] ?? s.normalize("NFKD");
    if ([...long].length > 1 && letter(s, long) === 0) joined.push([c, [...long], accent(s, long) ? 2 : full(s, long) ? 1 : 0]);
    else plainOnes.push(c);
  }
}
const sorted = plainOnes.sort((a, b) => full(text(a), text(b)) || a - b);
let p = 0, second = 1, third = 1, before = null;
for (const c of sorted) {
  const s = text(c);
  if (before === null || letter(before, s)) { p++; second = 1; third = 1; }
  else if (accent(before, s)) { second++; third = 1; }
  else if (full(before, s)) third++;
  weights.set(c, [p, second === 1 ? 1 : second + 1000, third * 4]);
  before = s;
}
// The last two bits of the variant say whether it is small or large, which `sensitivity: "case"` compares alone.
const size = by("case"), alike = new Map();
for (const c of sorted) alike.set(weights.get(c)[0], [...(alike.get(weights.get(c)[0]) ?? []), c]);
for (const group of alike.values()) {
  let rank = 0, last = null;
  for (const c of group.sort((a, b) => size(text(a), text(b)))) {
    if (last !== null && size(text(last), text(c)) !== 0) rank++;
    if (rank > 3) throw new Error("more than four sizes");
    weights.get(c)[2] += rank;
    last = c;
  }
}
signs.sort((a, b) => full("a" + text(a), "a" + text(b)) || a - b);
second = 1; third = 1; before = null;
for (const c of signs) {
  const s = "a" + text(c);
  if (before === null || accent(before, s)) { second++; third = 1; } else if (full(before, s)) third++;
  weights.set(c, [0, second, third]);
  before = s;
}
const digits = [..."0123456789"].map((d) => weights.get(d.charCodeAt(0))[0]);
if (digits.some((d, i) => d !== digits[0] + i)) throw new Error("the digits don't follow each other");
const quiet = new Intl.Collator("en", { ignorePunctuation: true }).compare;
const punctuation = Math.max(...sorted.filter((c) => quiet("a" + text(c), "a") === 0).map((c) => weights.get(c)[0]));
// Emoji aren't in the table: they all come after the last sign that Node puts before one.
const emoji = Math.max(...sorted.filter((c) => letter(text(c), "🎉") < 0).map((c) => weights.get(c)[0]));
const kana = Math.min(...sorted.filter((c) => c >= 0x3041 && c <= 0x3096).map((c) => weights.get(c)[0]));
const order = [];
let last = 0;
const step = (c, rest) => { order.push([c - last, ...rest].map((x) => typeof x === "string" ? x : b36(x)).join(" ")); last = c; };
const all = [...[...weights].map(([c, w]) => [c, w]), ...joined.map(([c, parts, more]) => [c, parts, more])].sort((a, b) => a[0] - b[0]);
for (const [c, w, more] of all) {
  if (more === undefined) { step(c, w[1] === 1 && w[2] === 4 ? [w[0]] : w); continue; }
  const list = w.map((ch) => ch.codePointAt(0));
  if (list.every((x) => weights.has(x) || korean(x))) step(c, ["=" + b36(more), ...list]);
}
// Time zones: what each is called at the offsets it has now.
const zones = new Map();
// Node lists some zones under an old name only, so the system's list of names is asked too.
const names = readFileSync("/usr/share/zoneinfo/tzdata.zi", "utf8").split("\n").flatMap((l) => /^Z (\S+)/.exec(l)?.[1] ?? /^L \S+ (\S+)/.exec(l)?.[1] ?? []);
for (const zone of new Set([...Intl.supportedValuesOf("timeZone"), ...names])) {
  if (!zone.includes("/") || zone.startsWith("Etc/")) continue;
  let write;
  try { write = Object.fromEntries(["long", "short", "longOffset"].map((n) => [n, new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: n })])); } catch { continue; } // newer than this Node
  const at = new Map();
  for (const month of [0, 3, 6, 9]) {
    const when = new Date(Date.UTC(2024, month, 15, 12));
    const name = (timeZoneName) => write[timeZoneName].formatToParts(when).find((x) => x.type === "timeZoneName").value;
    const m = /GMT(?:([+-])(\d+):(\d+))?/.exec(name("longOffset"));
    const minutes = m[1] ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0;
    at.set(minutes, `${minutes}:${name("long")}:${name("short")}`.replace(/:GMT[+-].*$/, ":"));
  }
  const key = [...at.values()].join("|");
  zones.set(key, [...(zones.get(key) ?? []), zone]);
}
const quoted = (s) => JSON.stringify(s).replace(/\$/g, "\\$");
writeFileSync(join(process.argv[2], "tables.blood"), `namespace web_js

// Made by scripts/make-tables.mjs from Unicode ${process.versions.unicode} and ICU ${process.versions.icu}. Numbers in OPEN_ORDER are in base 36.

/// Every character's place in the order of words: the distance to the character before, then letter, accent and variant.
/// Two missing numbers are 1. After "=" follow what to add to the accents (2) or variants (1), and the characters it counts as.
const OPEN_ORDER: str = ${quoted(order.join(","))}
/// The place of the digit 0, and of the last punctuation mark.
const OPEN_ZERO: u32 = ${digits[0]}
const OPEN_MARKS: u32 = ${punctuation}
/// The place after which emoji come.
const OPEN_SIGNS: u32 = ${emoji}
/// Where Japanese letters begin; Korean comes before them.
const OPEN_KANA: u32 = ${kana}
/// Letters with a mark that are letters of their own: "letter mark both,...".
const OPEN_OWN: str = "${own.map((x) => x.map(b36).join(" ")).join(",")}"
/// The names of time zones: "offset in minutes:long name:short name|...= zones".
const OPEN_ZONES: str = ${quoted([...zones].map(([key, list]) => `${key}= ${list.join(" ")} `).join(";"))}
`);
console.log(`${weights.size} places, ${joined.length} joined, ${zones.size} zone groups, digits at ${digits[0]}, punctuation up to ${punctuation}, emoji after ${emoji}, Japanese from ${kana}, ${own.length} letters of their own`);
