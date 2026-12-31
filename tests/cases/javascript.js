// A plain JavaScript program: no types, JSDoc comments, `var`, and imports of JavaScript and TypeScript files.
import { twice, Counter } from "./modules/plain.js";
import * as helper from "./modules/plain.js";
import { odd } from "./modules/odd.js";
import { Lowered } from "./modules/lowered.js";
import Pass, { double, plain } from "./modules/pass.js";
/** @param {number} n @returns {number} */
const f = (n) => twice(n) + 1;
var early = typeof later, value = f(4); console.log(early, value, this, odd(3), Object.keys(helper));
function later() { return arguments.length; }
console.log(later(1, 2, 3), "5" * "2", [] + {}, null + 1, 1 / 0, [10, 9, 1].sort(), "b" + "a" + +"a" + "a");
// TypeScript reports these as type errors. In JavaScript they are ordinary code.
const box = {}; box.name = "box"; box[1] = [1, "two", null]; value = "now a text"; console.log(box, value.length);
function Old(name) { this.name = name; } Old.prototype.hi = function () { return "hi " + this.name; }; const old = new Old("Ana"); old.extra = 1;
console.log(old.hi(), old, old instanceof Old, later.call(null), f("3"));
class Shape { #sides = 4; static made = 0; constructor() { Shape.made++; } get sides() { return this.#sides; } } console.log(new Shape().sides, Shape.made, new Counter().up().up().n);
const { a = 1, ...rest } = { b: 2, c: 3 }; label: for (var i = 0; i < 3; i++) for (;;) { if (i == "1") break label; continue label; } console.log(a, rest, i);
console.log(double(3), plain.twice === double, Pass.name, Pass.read(Pass.box), Pass.read(null), passed);
try { null.x; } catch (e) { console.log(e.name, e.message); } try { undeclared = 1; } catch (e) { console.log(e.name, e.message); }
console.log(await Promise.all([1, Promise.resolve(2)].map(async (x) => (await x) * 2)), (await import("./modules/plain.js")).twice(4));
{ const l = new Lowered(); l.size++; console.log(l.go(), l.marked, l.size); }
