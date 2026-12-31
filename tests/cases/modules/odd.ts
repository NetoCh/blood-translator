import { even, order } from "./even.js";
export function odd(n: number): boolean { return n === 0 ? false : even(n - 1); }
try { order.push("too early"); } catch (e) { (globalThis as any).early = String(e); console.log("odd ran first:", String(e), even(0)); }
