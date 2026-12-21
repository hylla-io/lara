/**
 * The form of the notes each paired device's Lära said it knows (lara-delat format.ts), from the Accept header of its own
 * signed /api/ calls. The host sends /sync/ itself and has no word for it there, so /sync/push reads it from here. Kept in
 * data/device-formats.json, so a restart does not take a new Lära for an old one.
 */
import { isDeviceId, isRecord } from "lara-delat";
import type { TextFile } from "./files.ts";

export interface DeviceFormats {
  /** Null for a device that never said. */
  get(device: string): number | null;
  note(device: string, format: number | null): Promise<void>;
}

export async function openDeviceFormats(file: TextFile): Promise<DeviceFormats> {
  const known = new Map<string, number>();
  try {
    const v = JSON.parse((await file.read()) ?? "null") as unknown;
    if (isRecord(v) && isRecord(v.devices)) for (const [d, n] of Object.entries(v.devices)) if (isDeviceId(d) && typeof n === "number") known.set(d, n);
  } catch {
    // A file that does not read is written anew: each device says its number again at its next call.
  }
  return {
    get: (device) => known.get(device) ?? null,
    async note(device, format) {
      if (format === null || known.get(device) === format) return;
      known.set(device, format);
      await file.write(JSON.stringify({ v: 1, devices: Object.fromEntries(known) }) + "\n").catch(() => undefined);
    },
  };
}
