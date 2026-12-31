// Places where a shortcut would give a slightly different answer: text beyond ASCII, order of evaluation,
// variables used too early, spread of unusual things, and long loops over iterators.
const flag = "a\u{1F600}b", lone = "\uD83D", nfd = "e\u0301";
console.log(flag.length, [...flag].length, flag.charCodeAt(1), flag.codePointAt(1), flag.at(-1), flag.slice(0, 2).length, encodeURIComponent("é😀"), nfd.normalize() === "é", nfd === "é");
console.log(lone.length, lone + "\uDE00" === "\u{1F600}", (lone + "\uDE00").length, [...(lone + "x")].length, "\u{1F600}".split("").length, "ß".toUpperCase(), "İ".toLowerCase().length, "ǆ".localeCompare("ǆ"));
console.log("日本語".indexOf("語"), "日本語".padEnd(5, "*"), "x\u2028y".length, "é".codePointAt(0), JSON.stringify(lone), "\0".length, "a\u0000b".split("\0").join("|"), isWellFormedLike(lone));
function isWellFormedLike(s: string): boolean { try { encodeURIComponent(s); return true; } catch (e) { return (e as Error).name !== "URIError"; } }
const keyed: Record<string, number> = { "é": 1, "\u{1F600}": 2 }; for (const k in keyed) console.log(k, k.length, keyed[k]); console.log([..."😀é"].map((c) => c.codePointAt(0)!.toString(16)).join(), /^.$/u.test("😀"), /^.$/.test("😀"), "😀x".replace(/./gu, "[$&]"));
// Order.
const log: string[] = []; const say = <T>(n: string, v: T): T => { log.push(n); return v; };
const obj: any = { get a() { log.push("get a"); return { b: 1 }; }, f(...xs: unknown[]) { log.push("call"); return xs.length; } };
say("target", obj)[say("key", "x")] = say("value", 1); say("o", obj).f(say("1", 1), ...say("2", [2, 3]), say("3", 3)); say("l", 1) + say("m", 2) * say("r", 3); obj.a.b += say("rhs", 1);
const { [say("ck", "a")]: { b = say("unused", 0), c = say("default", 5) }, ...others } = obj; [obj.p = say("dp", 1), obj.q] = [say("s1", 1), say("s2", 2)]; console.log(log.join(), b, c, Object.keys(others).join());
let n = 1; const arr = [10, 20, 30]; arr[n] = n = 2; console.log(arr.join(), n, n++ + n * n--, n); let s = "a"; s += (s = "b", s) + s; console.log(s);
// Too early.
try { early; let early = 1; } catch (e) { console.log(String(e)); } try { (() => later())(); const later = () => 1; } catch (e) { console.log(String(e)); } try { new Soon(); class Soon {} } catch (e) { console.log(String(e)); }
try { ((a = b2, b2 = 1) => a)(); } catch (e) { console.log(String(e)); } console.log(((x = 1, y = x + 1, { z = y * 2 } = {} as { z?: number }) => [x, y, z].join())()); try { typeof soon2; let soon2; } catch (e) { console.log(String(e)); }
// Spread and holes.
const holes = [1, , 3]; console.log([...holes].length, 1 in [...holes], 1 in holes, holes.map((x) => x).hasOwnProperty(1), { ...holes }, { ..."hi" }, { ...null, ...(() => 1), ...[9] }, [...new Uint8Array([1, 2]), ...new Set([3]), ...new Map([[4, 5]])]);
console.log(Math.max(...new Float64Array([1.5, 2.5])), Array.from({ length: 2, 0: "a", 1: "b" }), [..."ab"].entries().next().value, Object.assign([1, 2], [3]), [, ].length, [1, 2, 3].concat([4], 5 as any).length);
// More than a million steps.
function* many(max: number) { for (let i = 0; i < max; i++) yield i; } let steps = 0; for (const _ of many(1_100_000)) steps++; console.log(steps);
console.log(0.1 + 0.2, 1e21, 1e-7, -0, [-0], Object.is(-0 + 0, 0), 5 % -3, -5 % 3, 2 ** -1, 1 / 3, 123456789012345680000, 0xff, 1_000, (25).toString(36), (0.000001234).toString(), (1234.5678).toFixed(2), (1e21).toLocaleString === undefined, parseInt("08"), Number(""), Number(" 12 "), Number("1x"), 9007199254740993n * 3n, -7n / 2n, 7 >>> 1, -1 >>> 0, 1 << 31, ~5);
