// Arithmetic, text, functions, closures, objects, arrays.
function fib(n: number): number { return n < 2 ? n : fib(n - 1) + fib(n - 2); }
let counter = 0;
const inc = () => { counter += 1; return counter; };
class_free();
function class_free() { console.log("hoisted", typeof fib, typeof missing_name()); }
function missing_name(): undefined { return undefined; }

console.log(1 + 2 * 3, 7 % 4, 2 ** 10, 1 / 3, -0 === 0, 5 / 0);
console.log("a" + 1 + true, `x=${counter} $5 "q" \\ ${"é".length}`);
console.log(fib(15), inc(), inc(), counter);
const point = { x: 1, y: { z: "deep" }, sum(k: number) { return this.x + k; } };
point.x += 4;
console.log(point.x, point.y.z, point.sum(10), point["x"]);
const list = [3, 1, 2];
list.push(10);
console.log(list.map((v) => v * 2).join("-"), list.length, list.sort((a, b) => a - b).join());
const adders = [1, 2, 3].map((n) => (m: number) => n + m);
console.log(adders.map((f) => f(10)).join(" "));
let text = "";
for (let i = 0; i < 5; i++) { if (i === 3) continue; text += i; }
console.log(text);
try { (null as any).foo; } catch (e) { console.log((e as Error).name + ": " + (e as Error).message); }
