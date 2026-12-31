# blood-translator

Translates TypeScript and JavaScript projects to readable [Blood](https://github.com/anomalyco/blood) code and builds programs from it.
They give the same output as Node, except where [Limits](#limits) says otherwise. Python is planned, but nothing of it is built.

## Install

Blood only runs in Linux. In Windows the command uses WSL with Ubuntu by itself. Node 18 or newer is needed on both sides.

From this folder:

```powershell
npm install -g .
```

```powershell
blood-translator setup
```

`setup` downloads Blood, Clang and the JavaScript engine, about 1.3 GB on disk. `blood-translator doctor` shows whether something is missing.

## Use it

In the folder of a project:

| Command | What it does |
|---|---|
| `blood-translator check` | Says whether the project can be translated, and lists everything that is missing. Changes nothing. Takes seconds, about a minute with hundreds of files in a Windows folder, a few minutes with thousands |
| `blood-translator check --report FILE` | Also saves that list to a file, grouped by reason, with your code and npm packages counted apart. It is Markdown, or JSON when the name ends in `.json` |
| `blood-translator run` | Builds the project and runs it |
| `blood-translator build` | Builds a Linux program next to the project. `--release` makes a faster one, `-o NAME` names it |

The starting file is looked for in `package.json` (the `start` and `dev` scripts, `bin`, `main`), then under usual names such as
`src/index.ts` and `main.ts`. When `package.json` names a compiled file such as `dist/main.js`, its source is used. If several
files could be meant, nothing is guessed: name the file or the project's folder, as in `blood-translator build src/server.ts`.

- It follows the imports from there, also into npm packages, and leaves out everything else in the repository.
- It takes `.ts`, `.tsx`, `.js`, `.mjs` and `.cjs` files.
- The first build of a project takes 1 to 4 minutes, because it compiles the JavaScript engine too. Later ones take about 10 to 60 seconds without `--release`.
- The Blood code is in `~/ts2blood-work/build`; `build` prints the exact folder. `--out-dir FOLDER` puts it somewhere else.
- Something that can't be translated yet stops with its file, line and column.
- With several WSL distributions, `BLOOD_TRANSLATOR_WSL` names the one to use.

## Limits

- Node's own modules (`fs`, `http`, …), `process`, `Buffer` and `fetch` are not there yet, so most servers and tools can't run. `console` and timers are there.
- npm packages work when they are plain JavaScript and use nothing of Node. Packages with C or C++ parts never will.
- `import()` and `require()` need a fixed name.
- Code in `eval(...)` runs in the engine's interpreter. It can use the variables around it, but not private names (`#x`) or `super()`.
- Every file runs in strict mode, also old JavaScript files and npm packages that were written without it. A few old programs count on the difference.
- Slower than Node: see [docs/speed.md](docs/speed.md). How exact it is: see [docs/conformance.md](docs/conformance.md).

## Work on it

`scripts/setup.sh` downloads everything, including the official tests. The project was called ts2blood before, and some folders still are.

| Command (in WSL) | What it does |
|---|---|
| `scripts/check.sh` | Checks the translated test programs without building them |
| `scripts/test.sh [NAME…]` | Builds all test programs and compares them with Node, line by line |
| `scripts/test-cli.sh [--quick]` | Tests the `blood-translator` command; `--quick` leaves out the builds |
| `scripts/bench.sh` | Times everyday jobs in Node and Blood |
| `scripts/profile.sh PROGRAM` | Shows where a program spends its time |
| `scripts/test262.sh --every 60` | Runs every 60th strict-mode language test of Test262 through the translator |
| `scripts/test262.sh --batch 800` | Runs all of them, in about 40 minutes. `--again RESULTS.json` then builds only those that didn't pass |

The design is in [docs/superpowers/specs](docs/superpowers/specs/2026-12-30-ts2blood-design.md), the plan in
[docs/superpowers/plans](docs/superpowers/plans/2026-12-30-ts2blood.md).
