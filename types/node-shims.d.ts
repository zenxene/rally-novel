// Minimal Node type shims: devDependencies contain only typescript (zero dependencies first; see AGENTS.md),
// and without @types/node, tsc needs these declarations to pass. Only the surface this package actually uses is declared.
// If @types/node is introduced later, simply delete this file (otherwise declarations would be duplicated).
// Note: the any here is deliberate -- the shims carry no type safety; the real API types are exported by each layer's index.ts.

declare const console: {
  log: (...args: any[]) => void;
  error: (...args: any[]) => void;
  warn: (...args: any[]) => void;
};

declare const process: {
  argv: string[];
  cwd: () => string;
  exitCode: number | undefined;
  exit: (code?: number) => never;
};

declare class Buffer extends Uint8Array {
  static from(data: any, encoding?: string): Buffer;
  static concat(list: readonly Uint8Array[]): Buffer;
  static isBuffer(value: any): boolean;
  toString(encoding?: string): string;
}

declare class TextEncoder {
  encode(input?: string): Uint8Array;
}

declare class TextDecoder {
  constructor(label?: string, options?: { fatal?: boolean; ignoreBOM?: boolean });
  decode(input?: any): string;
}

declare class URL {
  constructor(url: string, base?: string | URL);
  href: string;
  pathname: string;
}

interface ImportMeta { url: string }

declare function setTimeout(fn: (...args: any[]) => void, ms?: number, ...args: any[]): any;
declare function clearTimeout(handle: any): void;
declare function queueMicrotask(fn: () => void): void;

declare module 'node:test' {
  export function test(name: string, fn: () => void | Promise<void>): void;
  export function describe(name: string, fn: () => void): void;
  export function it(name: string, fn: () => void | Promise<void>): void;
  export function before(fn: () => void | Promise<void>): void;
  export function after(fn: () => void | Promise<void>): void;
}

declare module 'node:assert/strict' {
  const assert: {
    (value: any, message?: string): asserts value;
    ok: (value: any, message?: string) => asserts value;
    equal: (actual: any, expected: any, message?: string) => void;
    notEqual: (actual: any, expected: any, message?: string) => void;
    deepEqual: (actual: any, expected: any, message?: string) => void;
    match: (actual: string, pattern: RegExp, message?: string) => void;
    doesNotMatch: (actual: string, pattern: RegExp, message?: string) => void;
    throws: (fn: () => any, message?: string | RegExp) => void;
    fail: (message?: string) => never;
  };
  export default assert;
}

declare module 'node:fs' {
  export function readFileSync(path: any, encoding?: string): any;
  export function writeFileSync(path: any, data: any): void;
  export function existsSync(path: any): boolean;
  export function mkdirSync(path: any, options?: { recursive?: boolean }): void;
  export function readdirSync(path: any): string[];
  export function mkdtempSync(prefix: string): string;
}

declare module 'node:os' {
  export function tmpdir(): string;
}

declare module 'node:path' {
  const path: any;
  export default path;
  export function join(...parts: string[]): string;
  export function dirname(p: string): string;
  export function resolve(...parts: string[]): string;
  export const sep: string;
}

declare module 'node:url' {
  export function fileURLToPath(url: any): string;
}

declare module 'node:zlib' {
  export function deflateSync(data: any, options?: any): Buffer;
  export function inflateSync(data: any, options?: any): Buffer;
  export function deflateRawSync(data: any, options?: any): Buffer;
  export function inflateRawSync(data: any, options?: any): Buffer;
  export function crc32(data: any): number;
}

declare interface AbortSignal {
  readonly aborted: boolean;
  readonly reason?: unknown;
}
