export { twice as double, Counter } from "./plain.js";
export * as plain from "./plain.js";
class Box { #v = 1; static read(o) { return o?.#v; } }
export default class { static read = Box.read; static box = new Box(); } if (true) { globalThis.passed = 1; }
