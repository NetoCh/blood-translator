// Code in a direct `eval` uses the variables around it.
const top = 1; let count = 0; var old = "old"; type Any = any;
import { twice } from "./modules/plain.js"; import * as all from "./modules/plain.js";
console.log(eval("top + 1"), eval("count = 5; count++; count"), count, eval("typeof old + typeof nothing"), eval("this"), eval("1;2;3"), eval(7 as Any), eval());
void twice; void all; // TypeScript drops imports that are only used inside the text
console.log(eval("twice(4)"), eval("Object.keys(all).join()"), eval("(() => twice(5))()"));
const fails = (f: () => unknown): string => { try { return "no error: " + String(f()); } catch (e) { return `${(e as Error).name}: ${(e as Error).message}`; } };
console.log(fails(() => eval("top = 2")), fails(() => eval("twice = 2")), top, fails(() => eval("var x = ;")), fails(() => eval("missing")), fails(() => eval("undeclared = 1")));
console.log(fails(() => { eval("later"); let later = 1; return later; }), fails(() => { eval("var hidden = 1"); return eval("typeof hidden"); }));
function f(this: Any, a: number, b = 2): Any {
  let inner = a + b; { const inner = "block"; console.log(eval("inner"), eval("a * b"), eval("arguments.length"), eval("this.name"), eval("new.target")); }
  const make = eval("(n) => { inner += n; return inner; }"); make(10); make(1); return [inner, eval("() => this.name")()];
}
console.log(f.call({ name: "me" }, 1), f.call({ name: "you" }, 1, 5));
class A { static made = eval("this.name + '!'"); x = eval("this.constructor.name"); hi(): string { return "A hi"; } get g(): number { return 7; } }
class B extends A { y = eval("super.hi()"); z = fails(() => eval("arguments")); constructor() { super(); eval("this.own = 3"); } hi(): string { return "B " + eval("super.hi()") + eval("super.g") + (() => eval("super.hi()"))(); } static s(): Any { return eval("super.name"); } }
console.log(A.made, new B(), new B().hi(), B.s(), fails(() => eval("super.x")), fails(() => eval("new.target")));
const fact = function self(n: number): number { return n < 2 ? 1 : eval("n * self(n - 1)"); }; console.log(fact(5), fails(function self() { eval("self = 1"); }));
const fs: Any[] = []; for (let i = 0; i < 3; i++) { const sq = i * i; fs.push(eval("() => i + ':' + sq + ':' + (count++)")); } console.log(fs.map((g) => g()), count);
function* g(n: number): Any { let v = n; while (v < 3) { const got: Any = yield eval("v++"); console.log("got", eval("got")); } } console.log([...g(0)]);
(async () => { let w = 1; await null; w = eval("w + 1"); console.log("async", w, await eval("Promise.resolve(w * 10)")); })();
{ const other = eval; const top = "block"; console.log(fails(() => other("top")), (0, eval)("typeof top"), (eval)("top")); void top; }
console.log(eval("let q = 1; { let q = 2; } q"), eval("function h() { return top; } h()"), eval("class K { #p = top; get() { return this.#p; } } new K().get()"), eval("[1, 2].map((x) => x + top)"), eval("`${top} ${count}`"));
{ const list = ["top + 1", "9"] as const; console.log(eval(...(list as Any)), eval("eval('top') + 1")); }
