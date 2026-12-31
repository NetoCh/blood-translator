import { odd } from "./odd.js";
export const order: string[] = []; export function even(n: number): boolean { return n === 0 ? true : odd(n - 1); } order.push("even ran", typeof odd);
