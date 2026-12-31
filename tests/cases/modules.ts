// Files that import each other: every kind of import and export, live values, circles, JSON, import().
import def, { counter, bump, type Shape, Kind as K } from "./modules/values.js";
import * as all from "./modules/values.js";
import { counter as again, deep, helper as h2, math } from "./modules/barrel.js";
import { even, order } from "./modules/even.js";
import data from "./modules/data.json" with { type: "json" };
import "./modules/effect.js";
console.log(def, counter, K.B, h2(2), deep, math.add(1, 2)); bump(); bump(); console.log(counter, again, all.counter);
console.log(all, Object.keys(all).join(), all[Symbol.toStringTag], "nope" in all, typeof all.default);
try { (all as any).counter = 9; } catch (e) { console.log(String(e)); }
console.log(even(10), even(7), order.join());
console.log(data.name, data.list.length, (globalThis as any).effect);
const s: Shape = { side: 2 }; console.log(s);
const lazy = await import("./modules/lazy.js"); console.log(lazy.value, lazy.default(3), (await import("./modules/lazy.js")) === lazy);
await import("./modules/broken.js").catch((e) => console.log(String(e))); await import("./modules/broken.js").catch((e) => console.log("again", String(e)));
console.log(typeof import.meta.url, import.meta.url.split("/").pop()!.split(".")[0]);
export const own = 1;
