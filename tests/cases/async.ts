// Order of jobs, errors, loops that wait, async generators, timers, and await outside functions.
const seen: string[] = [];
const say = (s: string) => { seen.push(s); console.log(s); };
const later = <T>(v: T, ms: number) => new Promise<T>((r) => setTimeout(() => r(v), ms));
async function a() { say("a1"); await b(); say("a2"); }
async function b() { say("b1"); await null; say("b2"); }
say("start"); const pa = a(); Promise.resolve().then(() => say("then1")).then(() => say("then2")).then(() => say("then3")); queueMicrotask(() => say("micro")); say("end");
await pa; say("after a");
async function ret() { return Promise.resolve("inner"); }
ret().then((v) => say("ret " + v)); Promise.resolve().then(() => say("r1")).then(() => say("r2")).then(() => say("r3")).then(() => say("r4")); await later(0, 5);
async function fails(n: number) { try { if (n === 0) throw new Error("sync"); await Promise.reject(new Error("async")); } catch (e) { say("caught " + (e as Error).message); return "ok"; } finally { say("finally"); await null; say("finally 2"); } }
console.log(await fails(0), await fails(1));
const settle = await Promise.allSettled([later(1, 3), Promise.reject("no"), 5]); console.log(settle);
console.log(await Promise.all([later("x", 6), later("y", 2)]), await Promise.race([later("slow", 20), later("fast", 1)]));
let sum = 0; for (let i = 0; i < 5; i++) { if (i === 2) continue; sum += await later(i, 1); if (i === 3) break; } console.log(sum);
for await (const x of [later("p1", 3), "plain", Promise.resolve("p2")]) say("item " + x);
async function* ticks(n: number) { try { for (let i = 0; i < n; i++) { await null; yield i; } } finally { say("ticks closed"); } }
for await (const t of ticks(5)) { if (t === 2) break; say("tick " + t); }
const all: number[] = []; for await (const t of ticks(3)) all.push(t); console.log(all);
async function* wrap(): AsyncGenerator<any, any, any> { const r = yield* ticks(2); try { yield Promise.resolve("resolved"); yield Promise.reject(new Error("rejected")); } catch (e) { yield "caught " + (e as Error).message; } return r ?? "end"; }
const w = wrap(); const queued = [w.next(), w.next(), w.next(), w.next(), w.next(), w.next()]; console.log(await Promise.all(queued));
const w2 = ticks(3); await w2.next(); console.log(await w2.return("early" as any), await w2.next());
class Repo { #rows = new Map([["1", "one"]]); async find(id: string) { await null; const r = this.#rows.get(id); if (!r) throw new RangeError(`no ${id}`); return r; } both = async () => [await this.find("1"), await this.find("1")]; }
const repo = new Repo(); console.log(await repo.both()); try { await repo.find("2"); } catch (e) { console.log(String(e)); }
const thenable = { then(ok: (v: string) => void) { say("thenable asked"); ok("from thenable"); } }; console.log(await (thenable as any));
queueMicrotask(() => say("queued")); const began = performance.now(); setTimeout(() => { const ran = performance.now() - began; say(`t2 after ${ran >= 24 && ran < 5000}`); }, 25); setTimeout(() => { say("t1"); Promise.resolve().then(() => say("micro in t1")); }, 1); let ticksLeft = 3; const iv = setInterval(() => { say("iv"); if (--ticksLeft === 0) clearInterval(iv); }, 60); clearTimeout(setTimeout(() => say("never"), 1));
const nested = async (n: number): Promise<number> => n <= 0 ? 0 : 1 + await nested(n - 1); console.log(await nested(50));
console.log(a, async () => {}, ticks, a().constructor === Promise, Object.prototype.toString.call(ticks(1)));
await later(null, 30); console.log(seen.length);
async function argsAsync(this: any) { await null; return [arguments.length, this?.k]; } console.log(await (argsAsync as any).call({ k: 1 }, 1, 2));
async function defaults(x = Promise.reject(new Error("in default"))) { await x; } await defaults().catch((e) => say(e.message));
async function badParam({ q }: any) { return q; } await badParam(undefined).catch((e) => say(e.constructor.name));
