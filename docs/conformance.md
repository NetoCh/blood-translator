# How exact is it?

Three separate checks, from closest to everyday code to most thorough. Date: 2026-12-31.
Blood 0.0.26, blood-js `078102f80a1967cb728bc1150816132cf30a35d6`, Test262 `3bdf15a6e251c469fea90cc613486b84272785a7`.

## 1. Programs compared with Node

`scripts/test.sh` translates every program in `tests/cases`, runs it in Node 18 and as a Blood program, and compares the
output line by line. Most run a second time while memory is freed after every few objects, which shows anything freed too early
(`builtins` and `exact`: after every few thousand; `memory` and `deep` make too many objects for that).

| Programs | What they cover | Lines equal to Node's |
|---|---|---|
| basic, expressions, statements, long | Operators, order of evaluation, loops, labels, `try`/`finally`, very long functions and lists | 80 of 80 |
| classes, tsonly | Private names, accessors, `super`, enums, namespaces, decorators, `using` | 61 of 61 |
| javascript, common, evals | Plain JavaScript files, CommonJS, `eval` that sees the variables around it | 33 of 33 |
| corners | Mistakes that the official tests brought up | 28 of 28 |
| generators, async, rejected | `yield*`, `await`, timers, order of microtasks, unhandled rejections | 120 of 120 |
| modules, packages | Imports in a circle, `import()`, JSON, npm packages | 27 of 27 |
| print | How `console.log` shows every kind of value | 107 of 107 |
| deep, memory | Deep recursion, long loops that allocate | 16 of 16 |
| builtins, exact, dates | Built-ins over wide ranges, number and text details | 107 of 107 |
| zones | Local time in 8 time zones, 1900 to 2050 | 20 of 20 in each |

## 2. Test262 through the translator

Test262 is the official test suite of JavaScript. Translated files are always strict modules, so the 1,575 language tests that
are only for non-strict code were left out.

**All other tests of the language**, 2026-12-31:

| Tests | Pass | Fail | Refused | Can't run here |
|---|---|---|---|---|
| 22,412 | 21,721 (96.9%) | 123 | 542 | 26 |

All were built and run once. The mistakes that showed up were fixed, and everything that hadn't passed was run again, up to three
times; tests that had passed were translated again each time, but not all of them were run again with the final code. To check
that, every 8th test (2,800) was built and run from scratch with the final code: every result was the same.

Why the 123 fail:

| Tests | Reason |
|---|---|
| 62 | They expect an old script, where `this` outside functions is the global object and `var` makes a global variable. |
| 30 | They need 100,000 calls inside each other. Node can't do that either. |
| 12 | Private names (`#x`) inside the text given to `eval`. |
| 5 | Details of `using`, which TypeScript rewrites into older code. |
| 4 | `yield*` hands on a new object instead of the inner iterator's own. |
| 3 | A promise that fails with nobody listening ends the program, as in Node. |
| 2 | A rule newer than Node 18: no private fields on objects that can't be extended. |
| 5 | One each: `import()` inside `eval`; `import()` of a `.json` file as text; `for...in` over a module that isn't ready; modules next to one that waits with `await`; the moment at which a promise with a broken `constructor` fails. |

Why 542 are refused, which means that the translator stops with a message:

| Tests | Reason |
|---|---|
| 267 | Kinds of import newer than Node 18: `import defer`, `import source`, importing text or bytes, unknown attributes. |
| 92 | Only allowed in old scripts, such as `await` as a name or a variable and a function sharing one. |
| 83 | `import(name)` where the name is only known when the program runs. |
| 35 | Names written with escapes such as `st\u0061tic`, which Node 18 or TypeScript misreads. |
| 32 | The test loads a broken module and expects the error while running. Here it is reported while translating. |
| 24 | Letters newer than Unicode 15. |
| 9 | Valid but rare code that TypeScript or Node 18 can't read. |

26 tests need functions that only a test host has (`$262`).

**Built-ins:** only every 60th test so far: 384 pass, 13 fail, 1 refused. That run is older than the fixes above.

## 3. The engine underneath

ts2blood uses the built-ins (text, dates, regular expressions, JSON, …) of the blood-js engine. The engine passes 47,886 of the
47,995 Test262 tests in `language` and `built-ins`, and fails none; 109 (`Atomics.wait` and `notify`) could not run.
`annexB` and `intl402` were not run. Three tests broken on purpose were all reported, so the count can be trusted.

**That score says more than it should.** Comparing built-ins with Node over wide ranges (`tests/cases/builtins.ts`,
`tests/cases/zones.ts`) found answers Test262 has no test for:

| What was wrong in the engine | Now |
|---|---|
| Local time: every date was treated as UTC | the computer's time zone, with summer time |
| `normalize()` knew only the letters that occur in Test262, not `é` | all of Unicode 15 |
| Reading dates such as `2/29/2024`; date and time without a zone read as UTC | Node's rules |
| `(0.5).toString(2)` lost everything after the point | Node's digits |
| `Math.acos` of numbers near 0 was wrong after 8 digits | right |
| `localeCompare` and `Intl.Collator` outside plain Latin letters | English order of ICU 72 |
| `"😀".split("")`, ignoring case outside ASCII in some patterns, names of time zones | as in Node |

There can be more of these. Built-ins that no test here covers are only as good as the engine.

## Known differences from Node

- The last digit of `Math.sin`, `Math.log`, `**` and similar can differ. The standard allows that.
- Unicode 17 letters (Node 18: Unicode 15), so a few new letters change case.
- `/[^\x00-\x7f]/i` misses `ſ` and `K` (Kelvin); with the `u` flag some patterns don't match `ſ` with `s`.
- Word order and date texts are right for English. Other languages have only what the engine knows.
  Word order was checked for Latin, Greek, Cyrillic, Hebrew, Arabic, Japanese, Korean, Chinese and emoji.
- `Intl.DateTimeFormat().resolvedOptions().timeZone` gives today's name, for example `Asia/Kolkata`, where Node says `Asia/Calcutta`.
- Error messages of rarer mistakes, and the lines under an error (`stack`), differ.
- `try { return; } finally { super(); }` in a constructor works, as the standard says. Node 18 throws an error there.
- Date setters such as `setSeconds` on an invalid date answer `NaN`, as the standard says, even if working out the argument gives that date a time.
- `yield*` hands on the value of the inner result in a new object, not the inner object itself.
- `console.log` is written in TypeScript and uses the program's own built-ins. A program that deletes or replaces those also changes what is printed.
- Every file is a strict module, so `this` outside functions is `undefined`. Old programs that rely on non-strict rules are refused or behave differently.
- Code given to `eval` can't use private names, `super()` or `import()`, and its error messages are worded differently.
  Functions made in `eval` see imported variables as they were at that moment. `eval(...list)` sees the variables around it, as the standard says; in Node 18 it doesn't.
- An import or export that doesn't exist, or a broken `.json` file, stops the translation, also when Node would only fail once `import()` runs.
- A module that waits with `await` also holds up the modules next to it.
- In a subclass constructor, `try { return; } catch { super(); }` throws an error, as the standard says. Node 18 lets the `catch` run.
