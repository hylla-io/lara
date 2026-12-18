/**
 * Hand-written in-memory fakes of the server's file edges, for tests.
 */
import type { BlobFiles } from "./blobs.ts";
import type { LogFiles } from "./changelog.ts";
import type { DeviceFiles } from "./devices.ts";

/**
 * Set failNextAfter to n and the next append writes only its first n bytes, then throws, as a
 * full disk does partway through a write.
 */
export function memoryLogFiles(): LogFiles & { data: Map<string, Uint8Array>; appends: number; failNextAfter: number | null; failReads: boolean } {
  const data = new Map<string, Uint8Array>();
  const fake = {
    data,
    appends: 0,
    failNextAfter: null as number | null,
    failReads: false,
    async append(path: string, bytes: Uint8Array) {
      const cut = fake.failNextAfter;
      fake.failNextAfter = null;
      const part = cut === null ? bytes : bytes.subarray(0, Math.min(cut, bytes.length));
      const old = data.get(path) ?? new Uint8Array();
      const next = new Uint8Array(old.length + part.length);
      next.set(old);
      next.set(part, old.length);
      data.set(path, next);
      if (cut !== null) throw new Error("no space left on the device");
      fake.appends += 1;
    },
    async readAll(path: string) {
      if (fake.failReads) throw new Error("the disk does not answer");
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

/** A text file held in memory; set failWrites to make write throw. */
export function memoryTextFile(text: string | null = null): { text: string | null; failWrites: boolean; writes: number; read(): Promise<string | null>; write(t: string): Promise<void> } {
  const fake = {
    text,
    failWrites: false,
    writes: 0,
    async read() {
      return fake.text;
    },
    async write(t: string) {
      if (fake.failWrites) throw new Error("the disk is full");
      fake.text = t;
      fake.writes += 1;
    },
  };
  return fake;
}
