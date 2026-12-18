/**
 * Paired devices: id, label, when paired, revoked or not, and the device's secret. They live in
 * one file, data/devices.json, mode 0600 in a folder of mode 0700. The secret leaves this module
 * only to check a signature, and once in the pairing link; list() never carries it.
 *
 * The file is read on every lookup, so a device paired or revoked from the command line counts
 * at once in a running server.
 */
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { buildPairLink, isDeviceId, isRecord, newPairing } from "lara-delat";

export interface DeviceFiles {
  read(): Promise<string | null>;
  /** Replaces the file whole, mode 0600. */
  write(text: string): Promise<void>;
}

export function nodeDeviceFiles(path: string): DeviceFiles {
  return {
    async read() {
      try {
        return await readFile(path, "utf8");
      } catch (e) {
        if ((e as { code?: string }).code === "ENOENT") return null;
        throw e;
      }
    },
    async write(text) {
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      const tmp = path + ".tmp-" + process.pid;
      await writeFile(tmp, text, { mode: 0o600 });
      await chmod(tmp, 0o600);
      await rename(tmp, path);
    },
  };
}

export interface Device {
  readonly id: string;
  readonly label: string;
  /** Epoch milliseconds. */
  readonly pairedAt: number;
  readonly revoked: boolean;
}

interface Stored extends Device {
  readonly secret: string;
}

export class DeviceInputError extends Error {
  override name = "DeviceInputError";
}

/** 1 to 64 characters, none of them a control character. */
export function isLabel(label: string): boolean {
  if (label.length < 1 || label.length > 64) return false;
  for (let i = 0; i < label.length; i++) {
    const c = label.charCodeAt(i);
    if (c < 32 || c === 127) return false;
  }
  return true;
}

function parse(text: string | null): Stored[] {
  if (text === null) return [];
  // A file that does not read is an error, never an empty list: that would drop every device.
  const value = JSON.parse(text) as unknown;
  if (!isRecord(value) || value.v !== 1 || !Array.isArray(value.devices)) throw new Error("devices.json is not a device list");
  return value.devices.map((d: unknown) => {
    if (!isRecord(d) || !isDeviceId(d.id) || typeof d.label !== "string" || typeof d.pairedAt !== "number" || typeof d.revoked !== "boolean" || typeof d.secret !== "string") {
      throw new Error("devices.json has a device it cannot read");
    }
    return { id: d.id, label: d.label, pairedAt: d.pairedAt, revoked: d.revoked, secret: d.secret };
  });
}

const visible = (d: Stored): Device => ({ id: d.id, label: d.label, pairedAt: d.pairedAt, revoked: d.revoked });

export interface DeviceRegistry {
  /** Makes a device and its pairing link. Show the link to the person once; it holds the secret. */
  pair(options: { label: string; base: string; randomBytes: (n: number) => Uint8Array; now: () => number }): Promise<{ device: Device; link: string }>;
  list(): Promise<Device[]>;
  /** False when no device has the id. */
  revoke(id: string): Promise<boolean>;
  /** The secret of a paired device that is not revoked; null otherwise. */
  secretFor(id: string): Promise<string | null>;
}

export function createDeviceRegistry(options: { files: DeviceFiles }): DeviceRegistry {
  const { files } = options;
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  };
  const save = (devices: readonly Stored[]): Promise<void> => files.write(JSON.stringify({ v: 1, devices }, null, 2) + "\n");

  return {
    async pair({ label, base, randomBytes, now }) {
      if (!isLabel(label)) throw new DeviceInputError("a label is 1 to 64 characters with no control characters");
      const p = newPairing({ base, randomBytes });
      return serial(async () => {
        const devices = parse(await files.read());
        if (devices.some((d) => d.id === p.device)) throw new Error("the new device id is taken; pair again");
        const stored: Stored = { id: p.device, label, pairedAt: now(), revoked: false, secret: p.secret };
        await save([...devices, stored]);
        return { device: visible(stored), link: buildPairLink(p) };
      });
    },
    list: () => serial(async () => parse(await files.read()).map(visible)),
    revoke: (id) =>
      serial(async () => {
        const devices = parse(await files.read());
        if (!devices.some((d) => d.id === id)) return false;
        await save(devices.map((d) => (d.id === id ? { ...d, revoked: true } : d)));
        return true;
      }),
    async secretFor(id) {
      const d = parse(await files.read()).find((x) => x.id === id);
      return d && !d.revoked ? d.secret : null;
    },
  };
}
