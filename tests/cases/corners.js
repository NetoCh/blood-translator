// Mistakes that the language's own tests brought up.
function id(x) { return x; }
function* walk() { yield 1; }
function walk_go() { return "go"; }
console.log(id(1), [...walk()], walk_go());

const sym = Symbol("test"), none = Symbol();
const o = { [sym]: () => {}, [none]: () => {}, k: class {}, [id("c")]: class {} };
console.log(o[sym].name, JSON.stringify(o[none].name), o.k.name, o.c.name);
const g = { *[sym]() {}, async [none]() {}, async *[id("both")]() {} };
console.log(g[sym].name, JSON.stringify(g[none].name), g.both.name);
let named, bare; named = () => {}; (bare) = () => {};
console.log(named.name, JSON.stringify(bare.name));

class C { static constructor() { return "static"; } constructor() { this.made = true; } }
console.log(C.constructor(), new C().made, Object.hasOwn(C, "constructor"));
class D extends C { static async constructor() {} }
console.log(new D().made, D.constructor.name);

class E extends C { constructor() {} }
class F extends C { constructor() { return { other: true }; } }
class G extends C { constructor() { try { return 1; } finally { seen.push("left"); } } }
class H extends C { constructor() { super(); try { return 0; } catch { return; } } }
const seen = [];
for (const X of [E, F, G, H, C]) try { console.log(new X()); } catch (e) { console.log(e.name); }

const tag = (t) => { seen.push(t[0], t.raw[0]); return tag; };
tag`x``y``\u{g``\01``fine\n`;
console.log(seen);
const parts = (t, ...v) => [t, ...v];
console.log(parts`\xg${1}right`, parts`a`.length);

const a = { b() { return this?._b; }, _b: { c: 42 }, d: { e() { return this === a.d; } } }, gone = null;
console.log((a?.b)().c, (a?.b)?.().c, ((a?.d.e))(), (a.b)?.().c, (gone?.b)?.());
try { (gone?.b)(); } catch (e) { console.log(e.name); }


const endless = { [Symbol.asyncIterator]() { return this; }, next() { return { done: false, value: "v" }; } };
async function* over() { try { yield* endless; } finally { console.log("closed"); } }
const it = over();
console.log(await it.next(), await it.return(Promise.resolve("waited")));

try { import.meta(); } catch (e) { console.log(e.name); }
import.meta.extra = 1;
console.log(delete import.meta.extra, import.meta.extra, Object.isExtensible(import.meta));
const proto = {}; Object.setPrototypeOf(import.meta, proto);
console.log(Object.getPrototypeOf(import.meta) === proto);
Object.freeze(import.meta);
console.log(Object.isFrozen(import.meta));
