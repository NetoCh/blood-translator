# ts2blood: design

Approved in conversation on 2026-12-30 ("Run with it"). Lines marked **My call** were not discussed.

## Intent

Translate any TypeScript program to [Blood](https://github.com/anomalyco/blood) completely and correctly.
JavaScript is part of that, and so is Python, as first asked and repeated on 2026-12-31. Python needs a translator
and built-ins of its own (step 6); this design doesn't cover it yet.
Speed comes second. An earlier idea, refusing code that can't be proven safe, was rejected.

Still open, asked but not answered: which TypeScript program goes through it first, and what having it in
Blood is for. The answer decides which Node features come first (step 4 below).

## Goals

- One command: `ts2blood app.ts` writes readable Blood and builds a working program.
- No TypeScript language feature is refused. Uncertain code runs slower, never differently.
- Correctness is measured: Test262 for the engine, and the same program in Node and in Blood with equal output.

## Non-goals

- npm packages with compiled C or C++ parts.
- Node and browser features beyond those added one by one. They are not part of TypeScript.
- Beating Node on speed. A similar project was about 13 times slower on everyday code.

## Anti-goals

- **A silent wrong answer.** If the translator meets something it doesn't handle yet, it stops and names the
  file, line and construct. It never emits a guess.
- Passing tests by running the original source in an interpreter and calling that a translation. Only `eval`
  and `new Function` may reach the engine's interpreter.

## Approaches considered

| Way | Gives | Costs |
|---|---|---|
| Embed the program as bytecode with an engine | Complete at once | Not a translation: no readable Blood |
| Translate only provable code | Fast, small output | Refuses most real programs |
| **Every function becomes Blood calling a runtime; fast versions later (picked)** | Complete and readable | Slow at first |

## How it works

1. **TypeScript's own compiler** (6.0.3, the newest with a JavaScript API) reads the files, reports type
   errors, and lowers what only TypeScript has: enums, namespaces, parameter properties, decorators. Types
   never change what a program does, so what is left is JavaScript to translate exactly.
2. **The translator** (TypeScript, runs in Node) walks that JavaScript and writes one Blood function for each
   JavaScript function. Each operation is a call to the runtime.
3. **The runtime** is a thin Blood package over [blood-js](https://github.com/adonm/blood-js)'s `web_js`
   (Apache-2.0): its values, heap, garbage collector and built-ins. Backup: bona-sh/bloodjs (MIT).
   The engine's own files are never changed. Each build works on a copy, and `src/cli.ts` adds a few lines to
   that copy: a place to keep what translated code still needs, the real clock, steps for generators and
   `async`, unhandled rejections, module exports, and short ways for ordinary properties. The build stops if a
   line it expects is not found.
4. **Translated functions are host functions of that engine**, so built-ins such as `map` can call them. A
   generated `match` picks the function by number, because Blood can't store a closure that captures.

| JavaScript | Blood |
|---|---|
| Any value | the engine's `Value` |
| Captured variables | cells on the engine's heap |
| `throw`, `try` | `fail` and `try`/`catch`, one error type |
| Generators, `async` | state machines with frames on the heap |
| `eval`, `new Function` | the engine's interpreter; a direct `eval(...)` runs in the scope around it, so a function with one keeps all its variables on the heap |
| `import`, `export` | variables of the other file's scope, read where they live |
| npm packages in JavaScript | translated too; `require("x")` with a fixed name works, and files run in strict mode |

## Order of work

1. Verify the engine against Test262.
2. Translate every language feature through the general version.
3. Several files, and npm packages in plain JavaScript.
4. The Node features the first real program needs.
5. Fast versions of typed functions, each with a check in front. Keep one only if results still match Node.
6. Python: its own design first. Its numbers, classes, errors and standard library differ from JavaScript's.

## Constraints

- Blood 0.0.26, the version blood-js uses. Blood has no backward compatibility before 1.0, so all Blood text
  is written in one module of the translator.
- Clang 16 or newer. Everything runs in WSL Ubuntu 22.04, without admin rights.
- **My call:** Clang 18 comes from Ubuntu 24.04's signed package archive, unpacked in a private folder,
  because 22.04 only has Clang 14 and 15.
- **My call:** the source lives in `Repositories/ts2blood`. Tools and builds live in `~/ts2blood-work` in
  Ubuntu, because Linux is slow on Windows folders.

## Left to the builder

File layout of the translator, names of runtime functions, test runner, output formatting.
