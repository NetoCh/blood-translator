// Generators: values in and out, return, throw, finally, yield*, spreading, methods.
function* count(n: number) { for (let i = 0; i < n; i++) yield i; return "done"; }
console.log([...count(4)].join(), Array.from(count(2)).length);
const g = count(1); console.log(g.next(), g.next(), g.next(), g.return("x" as any), g[Symbol.iterator]() === g);
function* talk(): Generator<string, string, any> { const a = yield "first"; console.log("got", a); const b = yield `second ${a}`; return `${a}${b}`; }
const t = talk(); console.log(t.next("ignored").value, t.next("A").value, t.next("B").value);
function* guarded() { try { yield 1; yield 2; } catch (e) { console.log("caught", e); yield 3; } finally { console.log("cleanup"); yield 4; } yield 5; }
let u = guarded(); console.log(u.next().value, u.throw("err").value, u.next().value, u.next().value, u.next().done);
u = guarded(); u.next(); console.log(JSON.stringify(u.return(9 as any)), JSON.stringify(u.next()), JSON.stringify(u.next()));
u = guarded(); try { u.throw(new Error("early")); } catch (e) { console.log(String(e)); } console.log(u.next().done);
for (const x of guarded()) { if (x === 2) break; console.log("loop", x); }
function* inner(): Generator<number, string, any> { try { const r = yield 1; console.log("inner got", r); yield 2; } finally { console.log("inner end"); } return "inner result"; }
function* outer(): Generator<any, any, any> { const r = yield* inner(); console.log(r); yield* [10, 20]; yield* "ab"; return r; }
const o = outer(); console.log(o.next().value, o.next("in").value, o.next().value, o.next().value, o.next().value, o.next().value, o.next().value);
const o2 = outer(); o2.next(); console.log(o2.return("bye"), o2.next());
class Tree { constructor(private kids: Tree[] = [], private v = 0) {} *[Symbol.iterator](): Generator<number> { yield this.v; for (const k of this.kids) yield* k; } }
console.log([...new Tree([new Tree([], 2), new Tree([new Tree([], 4)], 3)], 1)].join());
const obj = { *gen(...args: number[]) { yield arguments.length; yield* args; } }; console.log([...obj.gen(7, 8, 9)].join());
function* fibs() { let [a, b] = [0, 1]; while (true) { yield a; [a, b] = [b, a + b]; } }
const first: number[] = []; for (const f of fibs()) { if (f > 50) break; first.push(f); } console.log(first.join());
function* closures() { for (let i = 0; i < 3; i++) yield () => i; } console.log([...closures()].map((f) => f()).join());
function* params(a = (console.log("param"), 1)) { yield a; } const p = params(); console.log("made"); console.log(p.next().value);
function* nested() { outer: for (const a of [1, 2, 3]) { for (const b of [1, 2, 3]) { if (b === 2) continue outer; if (a === 3) break outer; yield a * 10 + b; } } switch (yield "sw") { case 1: yield "one"; case 2: yield "two"; break; default: yield "other"; } const x = (yield "l") + (yield "r"); return x; }
const n = nested(); console.log(n.next().value, n.next().value, n.next().value, n.next(1).value, n.next().value, n.next().value, n.next("L").value, n.next("R").value);
const self: any = (function* () { try { self.next(); } catch (e) { yield String(e); } })(); console.log(self.next().value);
console.log(Object.prototype.toString.call(g), count.constructor.name, g instanceof count, typeof count.prototype, count);
try { new (count as any)(); } catch (e) { console.log(String(e)); }
const [d1, , d3 = "def", ...ds] = count(6) as any; console.log(d1, d3, ds.join());
// Stopping a generator in the middle of destructuring closes the iterator that is being read.
{ const list = (name: string) => ({ [Symbol.iterator]: () => ({ next: () => ({ done: false, value: undefined }), return() { console.log("closed", name); return {}; } }) });
  function* declared(): Generator<string, void, any> { const [a = yield "a", [b] = yield "b"] = list("outer") as any; console.log(a, b); }
  function* assigned(): Generator<string, void, any> { let x: any, y: any; try { [x, y = yield "y"] = list("assigned") as any; } finally { console.log("finally", x, y); } console.log(x, y); }
  for (const g of [declared, assigned]) { const it = g(); console.log(it.next(), it.return(), it.next()); }
  const it = declared(); it.next(); console.log(it.next(1), it.next(list("inner"))); const other = assigned(); other.next(); console.log(other.next(2)); }
// Lists and arguments that are half finished while the function waits.
{ function* parts(): Generator<string, unknown[], number> { const a = [...[1, 2], yield "a", ...[{ n: 3 }], yield "b"]; return [a, Math.max(...[1], yield "c", ...[2, 3]), `${yield "d"}-${yield "e"}`, { ...{ x: 1 }, y: yield "f" }]; }
  const it = parts(); let r = it.next(); for (let n = 10; !r.done; n++) r = it.next(n); console.log(JSON.stringify(r.value));
  const later = <T,>(v: T): Promise<T> => new Promise((r) => setTimeout(() => r(v), 1));
  (async () => { const a = [...await later([1, 2]), await later(3), ...await Promise.all([later(4), later(5)])]; console.log(a, Math.min(...a, await later(0)), [await later({ k: 1 }), ...a].length); })(); }
