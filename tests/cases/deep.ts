// Deep recursion works, endless recursion is an error the program can catch, and it goes on afterwards.
function depth(n: number): number { return n === 0 ? 0 : 1 + depth(n - 1); }
console.log(depth(7000));
function forever(): number { return forever() + 1; }
try { forever(); } catch (e) { console.log(e instanceof RangeError, (e as Error).message); }
console.log(depth(100));
const nest = (n: number): any => n === 0 ? [] : [nest(n - 1)]; let d = 0; for (let x = nest(3000); x.length; x = x[0]) d++; console.log(d);
// Many variables make each call larger; the limit has to come in time all the same.
function wide(n: number, ...rest: number[]): number { const [a, b, c, d2, e, f, g, h] = rest, all = { a, b, c, d2, e, f, g, h }; try { return wide(n + 1, a + 1, b + a, c + b, d2 + c, e + d2, f + e, g + f, h + g) + all.a; } finally { if (n < 0) console.log(all); } }
try { wide(0, 1, 2, 3, 4, 5, 6, 7, 8); } catch (e) { console.log((e as Error).name); }
const chain = (n: number): number => [n].map((x) => x === 0 ? 0 : chain(x - 1) + 1)[0]; console.log(chain(1500)); try { chain(1e9); } catch (e) { console.log((e as Error).name); }
