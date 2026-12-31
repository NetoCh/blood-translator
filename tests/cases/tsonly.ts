// What only TypeScript has: enums, namespaces, parameter properties, decorators, `using`, assertions, overloads.
(Symbol as any).dispose ??= Symbol.for("dispose"); (Symbol as any).asyncDispose ??= Symbol.for("asyncDispose"); // Node 18 lacks them
enum Color { Red, Green = 5, Blue } enum Mixed { A = "a", B = 1 << 3 } const enum Fast { X = 1, Y }
console.log(Color.Blue, Color[5], Color, Mixed, Fast.Y);
namespace Geo { export const pi = 3; export namespace Deep { export function area(r: number) { return pi * r * r; } } let hidden = 1; export const seen = () => hidden++; } namespace Geo { export const more = pi + 1; }
console.log(Geo.Deep.area(2), Geo.more, Geo.seen(), Geo.seen(), Object.keys(Geo).join());
const trail: string[] = [];
function logged<T extends (...a: any[]) => any>(f: T, ctx: ClassMethodDecoratorContext): T { trail.push(`${ctx.kind} ${String(ctx.name)}`); return function (this: any, ...a: any[]) { trail.push("call " + String(ctx.name)); return f.apply(this, a); } as T; }
function sealed(c: any, ctx: ClassDecoratorContext) { ctx.addInitializer(() => trail.push("ready " + ctx.name)); }
function twice(_: undefined, ctx: ClassFieldDecoratorContext) { return (v: number) => v * 2; }
@sealed class Shape { @twice size = 4; constructor(readonly name: string, protected sides = 3) {} @logged describe(): string { return `${this.name}:${this.sides}:${this.size}`; } static #made = 0; static make() { return ++Shape.#made; } }
console.log(new Shape("tri").describe(), Shape.make(), Shape.make(), trail);
class Res { constructor(private n: string) { console.log("open", n); } [Symbol.dispose]() { console.log("close", this.n); } }
{ using a = new Res("a"); using b = new Res("b"); console.log("in block"); }
try { using c = new Res("c"); throw new Error("inside"); } catch (e) { console.log(String(e)); }
await (async () => { await using d = { async [Symbol.asyncDispose]() { await null; console.log("async close"); } }; console.log("async body"); })();
function over(a: string): string; function over(a: number): number; function over(a: any) { return a; } const x = over(1)! as unknown as number satisfies number; console.log(<number>x, over("s"));
abstract class Animal { abstract sound(): string; speak() { return this.sound() + "!"; } } class Dog extends Animal { override sound() { return "woof"; } } console.log(new Dog().speak());
interface P { x?: { y?: () => number } } const p: P = {}; console.log(p.x?.y?.(), p.x?.y, ({ x: { y: () => 4 } } as P).x?.y?.());
console.log(typeof this, (function (this: unknown) { return this; })());
function* pairs<const T extends readonly unknown[]>(t: T): Generator<T[number]> { yield* t; } console.log([...pairs([1, "two", null])]);
// Globals that are only declared, and a `delete` that is always an error.
declare var shared: number, missing: number;
(globalThis as any).shared = 1; shared = 5; shared++; console.log((globalThis as any).shared, typeof shared, typeof missing);
try { missing = 1; } catch (e) { console.log((e as Error).name, (e as Error).message); }
class Removes extends Object { go(): void { delete (super.toString as any); } } try { new Removes().go(); } catch (e) { console.log((e as Error).name, (e as Error).message); }
