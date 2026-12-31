// Control flow, scopes, destructuring, exceptions.
const out: unknown[] = [];
outer: for (let i = 0; i < 4; i++) {
  for (let j = 0; j < 4; j++) { if (j === 2) continue outer; if (i === 2) break outer; out.push(i * 10 + j); }
}
console.log(out.join());
const fs: (() => number)[] = [];
for (let i = 0; i < 3; i++) { fs.push(() => i); if (i === 1) i += 0; }
for (var v = 0; v < 3; v++) fs.push(() => v);
for (const k of [7, 8]) fs.push(() => k);
console.log(fs.map((f) => f()).join());
function sw(x: unknown): string {
  let r = "";
  switch (x) { case 1: r += "one "; case 2: r += "two "; break; default: r += "other "; case 3: r += "three "; }
  return r.trim();
}
console.log(sw(1), "|", sw(2), "|", sw(3), "|", sw("z"));
function tf(n: number): string {
  try { if (n === 0) return "try"; if (n === 1) throw new Error("boom"); if (n === 2) null!.toString(); }
  catch (e) { if (n === 1) return "caught " + (e as Error).message; return (e as Error).constructor.name; }
  finally { console.log("finally", n); if (n === 3) return "overridden"; }
  return "end";
}
console.log(tf(0)); console.log(tf(1)); console.log(tf(2)); console.log(tf(3)); console.log(tf(4));
function loops(): string { let s = ""; let i = 0; do { i++; if (i === 2) continue; s += i; } while (i < 4); while (true) { try { if (i-- < 2) break; continue; } finally { s += "f"; } } return s; }
console.log(loops());
const { a, b: { c = 5, ...restB }, ...others }: any = { a: 1, b: { d: 2, e: 3 }, z: 9, y: 8 };
console.log(a, c, JSON.stringify(restB), JSON.stringify(others));
let [p, , q = 10, ...rest]: any[] = [1, 2, undefined, 4, 5];
[p, q] = [q, p];
console.log(p, q, rest.join());
function params({ x = 1, y }: { x?: number; y?: number } = {}, [m, n]: number[] = [3, 4], ...more: number[]): string { return [x, y, m, n, more.length].join(); }
console.log(params(), params({ y: 2 }, [5, 6], 7, 8), params.length);
const target: any = {}; ({ a: target.a, b: target["b"] = 7 } = { a: 1 } as any); console.log(JSON.stringify(target));
for (const key in { one: 1, two: 2 }) console.log(key);
for (const [k, val] of Object.entries({ q: 1, r: 2 })) console.log(k, val);
try { early; let early = 1; } catch (e) { console.log(String(e)); }
try { (undefined as any)(); } catch (e) { console.log(String(e)); }
try { target.nope.deeper(); } catch (e) { console.log(String(e)); }
try { target.nope(); } catch (e) { console.log(String(e)); }
try { (notThere as any); } catch (e) { console.log(String(e)); }
try { const k = 1; (k as any) = 2; } catch (e) { console.log(String(e)); }
declare const notThere: unknown;
function closing() { const it = { [Symbol.iterator]() { return { next: () => ({ done: false, value: 1 }), return: () => { console.log("closed"); return {}; } }; } }; for (const x of it) { return x; } return 0; }
console.log(closing());
function args() { return arguments.length + ":" + Array.prototype.join.call(arguments, "-"); }
console.log((args as any)(1, 2, 3));
const obj = { get twice() { return this.n * 2; }, set twice(x) { this.n = x; }, n: 4, ["comp" + 1]() { return "computed"; } };
obj.twice = 6; console.log(obj.twice, (obj as any).comp1(), Object.keys(obj).join());
{ let shadow = 1; { let shadow = 2; out.push(shadow); } out.push(shadow); } console.log(out.slice(-2).join());
function Old(this: any, n: number) { this.n = n; } Old.prototype.get = function () { return this.n; };
const inst = new (Old as any)(3); console.log(inst.get(), inst instanceof Old);
enum Color { Red, Green = 5, Blue } namespace NS { export const v = 3; } console.log(Color.Blue, Color[5], NS.v);
console.log([3, 1, 2].sort((x, y) => y - x).join(), [1, 2, 3].reduce((s, x) => s + x, 0));
// Closing iterators from inside a destructuring target, and `arguments` in strict code.
{ let closed = 0; const odd = { [Symbol.iterator]: () => ({ next: () => ({ done: false, value: 1 }), return() { closed++; throw new Error("closing"); } }) };
  function* g(): Generator<undefined, void, any> { for ([...({} as any)[yield]] of [odd] as any) console.log("never"); }
  const it = g(); it.next(); try { it.return(); } catch (e) { console.log((e as Error).message, closed); }
  (function (..._: number[]) { const d = Object.getOwnPropertyDescriptor(arguments, "callee")!; console.log(typeof d.get, d.get === d.set, d.enumerable, d.configurable, arguments.length); try { (arguments as any).callee; } catch (e) { console.log((e as Error).name); } })(1, 2); }
