// Values still in use survive while millions of others are thrown away.
class Node2 { constructor(public v: number, public next: Node2 | null) {} }
const kept: Node2[] = []; const names = new Map<string, { n: number }>();
let total = 0;
function work(i: number): { sum: number; text: string } { const tmp = [i, { a: i }, "t" + i]; return { sum: (tmp[1] as any).a, text: tmp[2] as string }; }
for (let i = 0; i < 200_000; i++) {
  const r = work(i); total += r.sum + r.text.length;
  if (i % 20_000 === 0) { kept.push(new Node2(i, kept[kept.length - 1] ?? null)); names.set(r.text, { n: i }); }
}
console.log(total, kept.map((k) => k.v).join(), kept[9].next!.next!.v, [...names].map(([k, v]) => k + v.n).join());
const build = (d: number): any => d === 0 ? { leaf: "x" + d } : { l: build(d - 1), r: build(d - 1), t: "n" + d };
const count = (t: any): number => t.leaf ? 1 : count(t.l) + count(t.r) + t.t.length - 2;
let trees = 0; for (let i = 0; i < 20; i++) trees += count(build(10)); console.log(trees);
const makers = Array.from({ length: 5 }, (_, i) => { const big = "closure" + i; return () => big; }); let junk: unknown;
for (let i = 0; i < 100_000; i++) junk = { i, s: `${i}` }; console.log(makers.map((m) => m()).join(), JSON.stringify(junk));
function thrower(i: number): never { throw new Error("e" + i); }
let caught = 0; for (let i = 0; i < 20_000; i++) { const mine = { i }; try { thrower(i); } catch (e) { caught += (e as Error).message.length + mine.i * 0; } finally { caught += mine.i === i ? 0 : 1e9; } } console.log(caught);
function* gen(n: number) { const own = { label: "gen" }; for (let i = 0; i < n; i++) { const o = { i }; yield o; if (o.i !== i || own.label !== "gen") throw new Error("lost"); } } let gs = 0; for (const o of gen(40_000)) gs += o.i; console.log(gs);
async function loop(n: number) { const own = { label: "async" }; let s = 0; for (let i = 0; i < n; i++) { const o = { i, t: "v" + i }; await null; s += o.i + o.t.length; } return own.label + s; } console.log(await loop(40_000));
const big = Array.from({ length: 50_000 }, (_, i) => ({ i })); console.log(big.map((x) => ({ d: x.i * 2 })).filter((x) => x.d % 3 === 0).reduce((p, c) => p + c.d, 0));
const replaced = "a-b-c".repeat(2000).replace(/[a-c]/g, (m) => { const o = { m, more: [m, m] }; return o.more.join(""); }); console.log(replaced.length);
const sorted = Array.from({ length: 5000 }, (_, i) => ({ k: (i * 7919) % 5003 })).sort((a, b) => { const t = { d: a.k - b.k }; return t.d; }); console.log(sorted[0].k, sorted[4999].k);
