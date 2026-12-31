// Everyday kinds of work, each timed on its own. Prints a checksum and the milliseconds.
class Vec2 { constructor(public x: number, public y: number) {} add(o: Vec2): Vec2 { return new Vec2(this.x + o.x, this.y + o.y); } }
const jobs: [string, () => unknown][] = [
  ["calls (fib 24)", () => { function fib(n: number): number { return n < 2 ? n : fib(n - 1) + fib(n - 2); } return fib(24); }],
  ["loop with numbers", () => { let s = 0; for (let i = 0; i < 1_000_000; i++) s = (s + i * 3) % 1000003; return s; }],
  ["array fill and sum", () => { const a: number[] = []; for (let i = 0; i < 100_000; i++) a.push(i); let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; }],
  ["map, filter, reduce", () => Array.from({ length: 50_000 }, (_, i) => i).map((x) => x * 2).filter((x) => x % 3 === 0).reduce((p, c) => p + c, 0)],
  ["objects and methods", () => { let v = new Vec2(0, 0); const d = new Vec2(1, 2); for (let i = 0; i < 100_000; i++) v = v.add(d); return v.x + v.y; }],
  ["text building", () => { let s = ""; for (let i = 0; i < 20_000; i++) s += i % 10; return s.length + s.indexOf("9"); }],
  ["Map counting words", () => { const m = new Map<string, number>(); for (let i = 0; i < 50_000; i++) { const k = "w" + (i % 500); m.set(k, (m.get(k) ?? 0) + 1); } return m.size + m.get("w7")!; }],
  ["sort 20,000", () => { const a = Array.from({ length: 20_000 }, (_, i) => (i * 7919) % 20011); a.sort((x, y) => x - y); return a[10] + a[19_999]; }],
  ["JSON round trip", () => { const o = Array.from({ length: 2_000 }, (_, i) => ({ id: i, name: "n" + i, tags: ["a", "b"] })); return JSON.parse(JSON.stringify(o)).length; }],
  ["regular expressions", () => { let n = 0; for (let i = 0; i < 5_000; i++) if (/(\d+)-(\w+)/.test(`${i}-abc`)) n++; return n; }],
];
for (const [name, run] of jobs) {
  const t = performance.now(); const r = run(); const ms = performance.now() - t;
  console.log(JSON.stringify([name, r, ms]));
}
