// The small statement language between JavaScript and Blood.
// Every operation is a call to the runtime with operands that are already evaluated,
// so the order of statements is the order of evaluation.

export type Atom =
  | { a: "local"; name: string } // a Blood variable holding a JavaScript value
  | { a: "num"; v: number }
  | { a: "bool"; v: boolean }
  | { a: "undefined" }
  | { a: "null" }
  | { a: "hole" } // a missing array element, or a variable before its declaration ran
  | { a: "flag"; name: string }; // a Blood bool, wrapped into a value where one is needed

export type Arg =
  | Atom
  | { a: "text"; s: string } // literal text, such as a property name
  | { a: "raw"; s: string } // a Blood name that isn't a JavaScript value: a scope, an argument list
  | { a: "int"; v: number }
  | { a: "list"; items: Atom[] }
  | { a: "texts"; items: string[] };

export type Cond = { c: "flag"; name: string; not: boolean } | { c: "const"; v: boolean };

export type Type = "value" | "bool" | "scope" | "list" | "none" | "u32" | "result";

export type Stmt =
  | { s: "op"; dst: string | null; type: Type; fn: string; args: Arg[]; declare: boolean; keep?: string[] }
  | { s: "let"; name: string; type: Type; v: Arg | null }
  | { s: "set"; name: string; v: Arg }
  | { s: "if"; c: Cond; then: Stmt[]; else: Stmt[]; part?: boolean } // `part`: a piece of a long list, see group.ts
  | { s: "loop"; body: Stmt[] }
  | { s: "break" }
  | { s: "continue" }
  | { s: "return"; v: Atom }
  | { s: "throw"; v: Atom }
  | { s: "try"; result: string; body: Stmt[] } // runs body, keeps a failure in `result`
  | { s: "caught"; result: string; name: string; body: Stmt[] } // body runs if `result` holds a thrown value
  | { s: "rethrow"; result: string } // fails again with what `result` holds, if anything
  /** Stops the function with `v`. When it goes on, `dst` is what it was given. `state` is the block to go on with. */
  | { s: "suspend"; how: "start" | "yield" | "await"; v: Atom; dst: string; env: string; state?: number; keep?: string[] }
  | { s: "goto"; to: number } // go on with another block of a function that can stop
  | { s: "turn"; keep?: string[] } // the start of a loop turn or function: memory may be freed here
  | { s: "ok"; result: string } // the `try` that keeps `result` ended without a failure
  | { s: "note"; text: string };

export type Kind = "plain" | "arrow" | "method" | "getter" | "setter" | "base" | "derived" | "fields";

export type Flavor = "plain" | "generator" | "async" | "asyncGenerator";

export interface Fn {
  id: number;
  name: string; // the Blood function's name
  jsName: string;
  arity: number;
  kind: Kind;
  flavor: Flavor;
  body: Stmt[];
}

export const local = (name: string): Atom => ({ a: "local", name });
export const num = (v: number): Atom => ({ a: "num", v });
export const undef: Atom = { a: "undefined" };
export const text = (s: string): Arg => ({ a: "text", s });
export const raw = (s: string): Arg => ({ a: "raw", s });

/** True when nothing after this list of statements can run. */
export function ends(body: Stmt[]): boolean {
  const last = body[body.length - 1];
  if (!last) return false;
  switch (last.s) {
    case "return": case "throw": case "break": case "continue": case "goto": return true;
    case "if": return last.else.length > 0 && ends(last.then) && ends(last.else);
    case "loop": return !hasBreak(last.body);
    default: return false;
  }
}

/** True when a `break` in here would leave the loop around it. */
export function hasBreak(body: Stmt[]): boolean {
  return body.some((s) =>
    s.s === "break" ? true
    : s.s === "if" ? hasBreak(s.then) || hasBreak(s.else)
    : s.s === "try" || s.s === "caught" ? hasBreak(s.body)
    : false);
}
