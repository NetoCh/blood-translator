# How fast is it?

Measured on 2026-12-30 and 31 in WSL (Ubuntu 22.04, 12 processors), Node 18.16.1 and Blood 0.0.26, optimised builds (`--release`).

## Everyday jobs

`scripts/bench.sh` runs `tests/bench/bench.ts` in turns in Node and as a translated program. Time to start isn't counted.

| Job | Node | Blood | Slower |
|---|---|---|---|
| Calls: recursive `fib(24)` | 1.4 ms | 15.7 ms | 11× |
| Loop with numbers, 1,000,000 rounds | 3.5 ms | 39.6 ms | 11× |
| Fill and sum an array of 100,000 | 4.7 ms | 20.6 ms | 4× |
| `map`, `filter`, `reduce` over 50,000 | 4.4 ms | 34.0 ms | 8× |
| 100,000 new objects through a method | 4.6 ms | 91.2 ms | 20× |
| Build a text, 20,000 steps | 1.0 ms | 1.6 ms | 1.6× |
| Count words in a `Map`, 50,000 steps | 4.9 ms | 33.4 ms | 7× |
| Sort 20,000 numbers | 4.2 ms | 28.7 ms | 7× |
| JSON there and back, 2,000 objects | 1.8 ms | 2.2 ms | 1.2× |
| 5,000 regular expression tests | 0.6 ms | 5.8 ms | 10× |

Best of 9 runs each; the answers were equal every time. Runs vary: the middle run took up to 1.6 times as long as the best one.

These are short jobs of a few milliseconds. Node gets faster while a job repeats, so for long calculations the gap is wider:
the recursive `fib(35)` below takes 25 times as long. Starting is where Blood wins: 1.8 ms for an empty program, 52.7 ms for Node.

## Why it is slower, and what would change that

Translated code uses a general version of every operation: `a + b` first looks whether these are numbers, texts or objects,
and every value of an object is looked up by name. Node compiles the same way at first, then replaces busy code by versions
made for the types it sees.

ts2blood could do that ahead of time where TypeScript's types say `number`. A version written by hand shows what is possible:

| Recursive `fib(35)`, written by hand | Time |
|---|---|
| Node | 147 ms |
| Blood, general version | 3,743 ms |
| Blood, with numbers as numbers | 55 ms |

This is step 5 of the design and isn't built. The hand-written version covers only calls and arithmetic; objects, text and
arrays would gain less.
