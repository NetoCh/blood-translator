# blood-translator

Translates TypeScript and JavaScript to readable [Blood](https://github.com/anomalyco/blood) code and builds a program from it.
The program gives the same output as Node, except where [Limits](#limits) says otherwise. Python is planned, but nothing of it is built.

## Use it

In PowerShell, from this folder:

```powershell
wsl -d Ubuntu --cd "$PWD" -- bash scripts/ts2blood.sh app.ts -o app --release
```

- It takes `.ts`, `.tsx`, `.js`, `.mjs` and `.cjs` files, and they may import each other.
- `app` is a Linux program. Run it in WSL: `./app`.
- The Blood code is in `~/ts2blood-work/build/app/app`. `--out-dir FOLDER` puts it somewhere else.
- Without `--release` the build is quicker and the program slower.
- The first build takes 1 to 4 minutes, because it compiles the JavaScript engine too. Later ones take about 10 to 30 seconds without `--release`.
- Something that can't be translated yet stops with its file, line and column. Nothing is guessed.

On a new computer, run `scripts/setup.sh` once. It downloads Blood, Clang, blood-js and Test262 into `~/ts2blood-work`.

## Limits

- Node's own modules (`fs`, `http`, …), `process` and `Buffer` are not there yet. `console` and timers are.
- npm packages work when they are plain JavaScript and use nothing of Node. Packages with C or C++ parts never will.
- `import()` and `require()` need a fixed name.
- Code in `eval(...)` runs in the engine's interpreter. It can use the variables around it, but not private names (`#x`) or `super()`.
- Every file runs in strict mode, also old JavaScript files and npm packages that were written without it. A few old programs count on the difference.
- Slower than Node: see [docs/speed.md](docs/speed.md). How exact it is: see [docs/conformance.md](docs/conformance.md).

## Work on it

| Command (in WSL) | What it does |
|---|---|
| `scripts/check.sh` | Checks the translated test programs without building them |
| `scripts/test.sh [NAME…]` | Builds all test programs and compares them with Node, line by line |
| `scripts/bench.sh` | Times everyday jobs in Node and Blood |
| `scripts/profile.sh PROGRAM` | Shows where a program spends its time |
| `scripts/test262.sh --every 60` | Runs every 60th strict-mode language test of Test262 through the translator |
| `scripts/test262.sh --batch 800` | Runs all of them, in about 40 minutes. `--again RESULTS.json` then builds only those that didn't pass |

The design is in [docs/superpowers/specs](docs/superpowers/specs/2026-12-30-ts2blood-design.md), the plan in
[docs/superpowers/plans](docs/superpowers/plans/2026-12-30-ts2blood.md).
