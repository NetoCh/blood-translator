// What a translated program can use besides the JavaScript language itself.
interface Console {
  log(...values: unknown[]): void; info(...values: unknown[]): void; debug(...values: unknown[]): void;
  error(...values: unknown[]): void; warn(...values: unknown[]): void;
  dir(value: unknown, options?: { depth?: number | null }): void; assert(ok?: unknown, ...values: unknown[]): void;
  group(...values: unknown[]): void; groupEnd(): void;
  count(label?: string): void; countReset(label?: string): void; time(label?: string): void; timeEnd(label?: string): void;
}
declare var console: Console;
declare function setTimeout(run: (...args: any[]) => void, delay?: number, ...args: any[]): number;
declare function setInterval(run: (...args: any[]) => void, delay?: number, ...args: any[]): number;
declare function setImmediate(run: (...args: any[]) => void, ...args: any[]): number;
declare function clearTimeout(id: number | undefined): void;
declare function clearInterval(id: number | undefined): void;
declare function clearImmediate(id: number | undefined): void;
declare function queueMicrotask(run: () => void): void;
declare const performance: { now(): number; readonly timeOrigin: number };
