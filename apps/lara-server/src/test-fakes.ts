/**
 * Hand-written in-memory fakes of the server's file edges, for tests.
 */
import type { BlobFiles } from "./blobs.ts";
import type { LogFiles } from "./changelog.ts";
import type { DeviceFiles } from "./devices.ts";

export function memoryLogFiles(): LogFiles & { data: Map<string, Uint8Array>; appends: number } {
  const data = new Map<string, Uint8Array>();
  const fake = {
    data,
    appends: 0,
    async append(path: string, bytes: Uint8Array) {
      const old = data.get(path) ?? new Uint8Array();
      const next = new Uint8Array(old.length + bytes.length);
      next.set(old);
      next.set(bytes, old.length);
      data.set(path, next);
      fake.appends += 1;
    },
    async readAll(path: string) {
      const d = data.get(path);
      return d ? new Uint8Array(d) : null;
    },
    async readRange(path: string, start: number, end: number) {
      return (data.get(path) ?? new Uint8Array()).slice(start, end);
    },
    async list(dir: string) {
      const prefix = dir.endsWith("/") ? dir : dir + "/";
      return [...data.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes("/")).map((k) => k.slice(prefix.length));
    },
  };
  return fake;
}

export function memoryBlobFiles(): BlobFiles & { data: Map<string, Uint8Array> } {
  const data = new Map<string, Uint8Array>();
  return {
    data,
    async sizes() {
      return new Map([...data].map(([k, v]) => [k, v.length]));
    },
    async write(hash, bytes) {
      data.set(hash, new Uint8Array(bytes));
    },
    async read(hash) {
      return data.get(hash) ?? null;
    },
  };
}

export function memoryDeviceFiles(): DeviceFiles & { text: string | null } {
  const fake = {
    text: null as string | null,
    async read() {
      return fake.text;
    },
    async write(text: string) {
      fake.text = text;
    },
  };
  return fake;
}

/** Ids 00000000-0000-4000-8000-000000000001, ...2, and so on. */
export function counterIds(): () => string {
  let n = 0;
  return () => "00000000-0000-4000-8000-" + String(++n).padStart(12, "0");
}

export const encode = (text: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
