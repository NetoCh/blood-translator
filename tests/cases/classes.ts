// Fields, private names, accessors, static members, super, new.target, extending built-ins.
class Animal {
  static count = 0;
  static #secret = "s";
  legs = 4;
  #name: string;
  ["dyn" + 1] = "computed";
  onlyArrow = () => this.#name;
  constructor(name: string) { this.#name = name; Animal.count++; this.hello(); }
  hello() {}
  get name() { return this.#name; }
  set name(v: string) { this.#name = v.toUpperCase(); }
  #shout() { return this.#name + "!"; }
  shout() { return this.#shout(); }
  static peek(a: Animal) { return #name in a ? a.#name : "no"; }
  static get secret() { return Animal.#secret; }
  static { this.count = 10; }
  toString() { return `Animal(${this.#name})`; }
}
class Dog extends Animal {
  tricks: string[] = ["sit"];
  constructor(name: string, extra?: string) { super(name); if (extra) this.tricks.push(extra); }
  hello() { console.log("hello, tricks:", this.tricks); }
  shout() { return super.shout() + " woof"; }
  get name() { return "dog " + super.name; }
  set name(v) { super.name = v; }
  static peek(a: Animal) { return "D" + super.peek(a); }
  toString() { return "Dog<" + super.toString() + ">"; }
}
const d = new Dog("rex", "roll");
console.log(d.name, d.shout(), d.tricks.join(), `${d}`, d.onlyArrow(), d.legs, (d as any).dyn1);
d.name = "max"; console.log(d.name, Dog.peek(d), Animal.peek({} as any), Animal.count, Dog.count, Animal.secret);
console.log(d instanceof Animal, Object.getPrototypeOf(Dog) === Animal, Dog.name, Dog.length, typeof Dog);
console.log(Object.keys(d).join(), JSON.stringify(d), Object.getOwnPropertyNames(Dog.prototype).join());
try { (Animal as any)(); } catch (e) { console.log(String(e)); }
try { Animal.prototype.shout.call({} as any); } catch (e) { console.log(String(e)); }
class Early extends Animal { constructor() { try { this.legs; } catch (e) { console.log(String(e)); } super("b"); } }
new Early();
class Stack<T> extends Array<T> { top() { return this[this.length - 1]; } }
const st = new Stack<number>(); st.push(1, 2, 3); console.log(st.top(), st.length, st instanceof Stack, Array.isArray(st), st.map((x) => x * 2) instanceof Stack);
class AppError extends Error { code = 7; constructor(m: string) { super(m); this.name = "AppError"; } }
try { throw new AppError("bad"); } catch (e) { const x = e as AppError; console.log(x.name, x.message, x.code, x instanceof AppError, x instanceof Error, String(x)); }
class M extends Map<string, number> { #hits = 0; get(k: string) { this.#hits++; return super.get(k); } get hits() { return this.#hits; } }
const mm = new M([["a", 1]]); console.log(mm.get("a"), mm.get("b"), mm.hits, mm.size);
abstract class Shape { abstract area(): number; describe() { return `${new.target === undefined} ${this.constructor.name} ${this.area()}`; } constructor() { console.log(new.target.name); } }
class Sq extends Shape { constructor(private readonly side: number) { super(); } area() { return this.side ** 2; } }
console.log(new Sq(3).describe());
const Mixin = <T extends new (...a: any[]) => object>(B: T) => class extends B { mixed = true; };
const Mixed = Mixin(Sq); const mx = new Mixed(2); console.log(mx.mixed, mx.area(), Mixed.name === "");
class Chain { v = 1; add(n: number) { this.v += n; return this; } static make() { return new this(); } } console.log(Chain.make().add(2).add(3).v);
const o = { a: 1, m() { return super.toString === Object.prototype.toString; }, __proto__: { b: 2 } } as any; console.log(o.m(), o.b);
class G { static x = 1; static y = G.x + 1; static z = this.y + 1; } console.log(G.x, G.y, G.z);
let order = ""; class Ord { [(order += "a", "p")] = (order += "c"); static [(order += "b", "q")] = (order += "d"); } new Ord(); console.log(order);
const Named = class {}; console.log(Named.name, new (class Foo { bar = 1; })());
try { class X extends (5 as any) {} } catch (e) { console.log(String(e)); }
try { class T { static a = Tz; } const Tz = 1; } catch (e) { console.log(String(e)); }
class Ret { constructor() { return { other: 1 } as any; } } console.log(new Ret());
// Property short cuts must give way to anything unusual.
{
  class Base { get up() { return "getter"; } set up(v: string) { log2.push("setter " + v); } shared() { return "shared"; } } const log2: string[] = [];
  class Kid extends Base { own = 1; } const k: any = new Kid(); k.up = "x"; console.log(k.up, Object.keys(k).join(), log2.join(), k.shared());
  const frozen: any = Object.freeze({ a: 1 }); try { frozen.a = 2; } catch (e) { console.log(String(e)); } try { frozen.b = 2; } catch (e) { console.log(String(e)); }
  const parent = Object.defineProperty({}, "fixed", { value: 1 }); const child: any = Object.create(parent); try { child.fixed = 2; } catch (e) { console.log(String(e)); }
  const seen: any = Object.create(new Proxy({}, { get: (_, p) => "asked " + String(p), set: (_, p, v) => { log2.push(`caught ${String(p)}=${v}`); return true; } })); seen.z = 1; console.log(seen.q, log2.at(-1), Object.keys(seen).length);
  const bare: any = Object.create(null); bare.x = 1; console.log(bare.x, bare.toString, "x" in bare); const arr: any = [1, 2]; arr.extra = "e"; console.log(arr.extra, arr.length, arr.missing, arr[5]);
  class Stack<T> extends Array<T> { top() { return this[this.length - 1]; } } const st = new Stack<number>(); st.push(4, 5); console.log(st.top(), st.length, st instanceof Stack, "text".length, ("text" as any).nope);
  (Object.prototype as any).late = "late"; console.log((k as any).late, ({} as any).late); delete (Object.prototype as any).late; console.log(k.late); const o: any = { b: 1, a: 2, 1: "n", 0: "z" }; o.c = 3; console.log(Object.keys(o).join());
  Kid.prototype.shared = () => "patched"; console.log(k.shared()); (k as any).shared = () => "mine"; console.log(k.shared()); delete k.shared; console.log(k.shared()); const g: any = { get v() { return 7; }, w: 1 }; Object.defineProperty(g, "w", { get: () => "now a getter" }); console.log(g.v, g.w);
  let t = ""; for (let i = 0; i < 300; i++) t += i + (i % 7 ? "" : "é"); console.log(t.length, t.slice(100, 120), "é" + 1.5 + "\u{1F600}" + -0, t === t.split("").join(""), new Map([[t, 1]]).get(t.concat("")));
}
// Private fields that nothing uses.
class Unused { #x
  #y
  static #z = 1 }
console.log(new Unused());
