/** The one clean-up of notes deleted for good on this device (purged-notes.ts), over its real stores. */
import { appletParts } from "./applet-boot.ts";
import { openIdbStore } from "./canvas-idb.ts";
import type { DeviceStore } from "./canvas-store.ts";
import { httpTransport } from "./canvas-transport.ts";
import { deviceKeep, hostKv, type StorageLike } from "./device-keep.ts";
import { createPurgedNotes } from "./purged-notes.ts";
import { send, type SendInit } from "./transport.ts";

let store: Promise<DeviceStore | null> | null = null;

export const purgedNotes = createPurgedNotes({
  transport: httpTransport((path, init) => send(path, init as SendInit)),
  local: () => (globalThis as { localStorage?: StorageLike }).localStorage ?? null,
  keep: deviceKeep,
  kv: () => hostKv(globalThis),
  store: () => (appletParts() !== null ? Promise.resolve(null) : (store ??= openIdbStore())),
  lost: () => appletParts()?.board.takeLost() ?? [],
});

/** This device, as the notebook names it. */
export const thisDevice = (): string => (/iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? "this iPad" : "this device");
