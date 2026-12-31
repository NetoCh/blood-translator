// The few Node functions the translator uses, declared here to avoid a dependency on @types/node.
declare module "node:fs" {
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function writeFileSync(path: string, data: string): void;
  export const realpathSync: { (path: string): string; native(path: string): string };
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options: { recursive: boolean }): void;
  export function statSync(path: string): { isDirectory(): boolean; isFile(): boolean };
  export function statSync(path: string, options: { throwIfNoEntry: false }): { isDirectory(): boolean; isFile(): boolean } | undefined;
  export function readdirSync(path: string): string[];
  export function readdirSync(path: string, options: { withFileTypes: true }): { name: string; isDirectory(): boolean; isFile(): boolean }[];
  export function cpSync(from: string, to: string, options: { recursive: boolean }): void;
  export function openSync(path: string, flags: string): number;
  export function readSync(file: number, into: Bytes, offset: number, length: number, position: number): number;
  export function closeSync(file: number): void;
  export function rmSync(path: string, options: { recursive?: boolean; force?: boolean }): void;
}
declare module "node:path" {
  export function join(...parts: string[]): string;
  export function resolve(...parts: string[]): string;
  export function dirname(path: string): string;
  export function relative(from: string, to: string): string;
  export function basename(path: string, ext?: string): string;
}
declare module "node:child_process" {
  export function spawnSync(cmd: string, args: string[], options: object): { status: number | null; signal: string | null; error?: Error & { code?: string }; stdout: string; stderr: string };
}
declare module "node:crypto" { export function createHash(kind: "sha256"): { update(text: string): { digest(as: "hex"): string } }; }
declare module "node:vm" { export class Script { constructor(code: string, options?: { filename?: string }); } }
declare module "node:url" { export function fileURLToPath(url: string | URL): string; }
interface Bytes { toString(encoding: "latin1"): string }
declare const Buffer: { alloc(size: number): Bytes };
declare const process: { cwd(): string; argv: string[]; env: Record<string, string | undefined>; exit(code: number): never; exitCode: number };
declare const console: { log(...a: unknown[]): void; error(...a: unknown[]): void };
declare class URL { constructor(url: string, base?: string); }
interface ImportMeta { url: string }
