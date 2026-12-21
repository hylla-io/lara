/**
 * Hand-written in-memory fakes of the server's file edges, for tests.
 */
import type { BlobFiles } from "./blobs.ts";
import { crc32 } from "./png.ts";
import type { LogFiles } from "./changelog.ts";
import type { DeviceFiles } from "./devices.ts";

/**
 * Set failNextAfter to n and the next append writes only its first n bytes, then throws, as a
 * full disk does partway through a write.
 */
export function memoryLogFiles(): LogFiles & { data: Map<string, Uint8Array>; modifiedAt: Map<string, number>; appends: number; failNextAfter: number | null; failReads: boolean } {
  const data = new Map<string, Uint8Array>();
  /** When a file was last written, for a test that says so; else long ago, so the time in a copy's name decides. */
  const modifiedAt = new Map<string, number>();
  const fake = {
    data,
    modifiedAt,
    async modified(path: string) {
      return data.has(path) ? (modifiedAt.get(path) ?? 0) : null;
    },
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
    // The rewrite a compaction needs (changelog.ts compactPurged), as the node files do it.
    async writeAll(path: string, bytes: Uint8Array) {
      data.set(path, bytes.slice());
    },
    async rename(from: string, to: string) {
      const d = data.get(from);
      if (d === undefined) throw new Error("no such file: " + from);
      data.set(to, d);
      data.delete(from);
    },
    async remove(path: string) {
      data.delete(path);
    },
    // A hard link: the bytes under the new name stay as they are when the old name is replaced.
    async link(existing: string, newPath: string) {
      const d = data.get(existing);
      if (d === undefined) throw new Error("no such file: " + existing);
      if (data.has(newPath)) throw new Error("the file exists: " + newPath);
      data.set(newPath, d);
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

/** A PNG's chunk: length, type, data and its CRC. */
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

/**
 * The bytes of a PNG of this size: signature, IHDR (8-bit RGBA), one IDAT and IEND. The image data
 * is not real deflate: the server reads the chunks around it and never decodes the pixels.
 */
export function pngBytes(width: number, height: number, options: { depth?: number; colour?: number } = {}): Uint8Array {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr[8] = options.depth ?? 8;
  ihdr[9] = options.colour ?? 6;
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", new Uint8Array([120, 156, 1, 2, 3])), chunk("IEND", new Uint8Array())];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (const b of bytes) text += String.fromCharCode(b);
  return btoa(text);
}
