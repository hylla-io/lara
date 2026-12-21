/**
 * The device store in IndexedDB: one database, three object stores. "ink" holds each stroke under
 * [page, id], "outbox" the unsent changes under a rising key, "meta" each page's cursor. Every
 * write is one transaction, so a stroke and its outbox entry are kept together or not at all.
 * Browser only; the logic around it is tested with MemoryDeviceStore.
 */
import { type DeviceStore, type DeviceWrite, type KeptInk, type KeptView, type OutboxEntry, unsentOn } from "./canvas-store.ts";

const DB_NAME = "lara-canvas";
const DB_VERSION = 1;
/** Above every id character: the end of one page's key range. */
const LAST = String.fromCharCode(0xffff);

function done(request: IDBRequest): Promise<unknown> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function finished(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
  });
}

/** Opens the store; null when this browser gives no IndexedDB (a private window on an old Safari). */
export async function openIdbStore(): Promise<DeviceStore | null> {
  const factory = globalThis.indexedDB;
  if (factory === undefined) return null;
  let db: IDBDatabase;
  try {
    const open = factory.open(DB_NAME, DB_VERSION);
    open.onupgradeneeded = () => {
      const d = open.result;
      if (!d.objectStoreNames.contains("ink")) d.createObjectStore("ink", { keyPath: ["page", "id"] });
      if (!d.objectStoreNames.contains("outbox")) d.createObjectStore("outbox", { keyPath: "key", autoIncrement: true });
      if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta");
    };
    db = (await done(open)) as IDBDatabase;
  } catch {
    return null;
  }
  return {
    lasting: true,
    async loadPage(page) {
      const tx = db.transaction(["ink", "meta"], "readonly");
      const range = IDBKeyRange.bound([page, ""], [page, LAST]);
      const [ink, cursor] = await Promise.all([done(tx.objectStore("ink").getAll(range)), done(tx.objectStore("meta").get("cursor:" + page))]);
      const list = (ink as KeptInk[]).sort((a, b) => a.order - b.order);
      return { ink: list, cursor: typeof cursor === "string" ? cursor : null };
    },
    async loadOutbox() {
      const tx = db.transaction("outbox", "readonly");
      return (await done(tx.objectStore("outbox").getAll())) as OutboxEntry[];
    },
    // Not async up to the transaction: a caller's write is started in the caller's own task, so a
    // stroke handed over at pen-up is in IndexedDB's queue before anything else runs.
    write(change: DeviceWrite) {
      // Relaxed durability where the browser has it: the write is not held for a disk flush.
      const tx = (db.transaction as (names: string[], mode: IDBTransactionMode, options?: { durability?: "default" | "strict" | "relaxed" }) => IDBTransaction)
        .call(db, ["ink", "outbox", "meta"], "readwrite", { durability: "relaxed" });
      const ink = tx.objectStore("ink");
      for (const k of change.put ?? []) ink.put(k);
      for (const r of change.remove ?? []) ink.delete([r.page, r.id]);
      const outboxStore = tx.objectStore("outbox");
      for (const e of change.replaceOutbox ?? []) if (e.key > 0) outboxStore.put(e);
      if (change.cursor) tx.objectStore("meta").put(change.cursor.cursor, "cursor:" + change.cursor.page);
      if (change.view) tx.objectStore("meta").put(change.view.view, "view:" + change.view.page);
      const keys = (change.outbox ?? []).map((e) => done(outboxStore.add({ page: e.page, op: e.op })));
      return finished(tx).then(() => Promise.all(keys)) as Promise<number[]>;
    },
    async loadView(page) {
      const tx = db.transaction("meta", "readonly");
      const v = (await done(tx.objectStore("meta").get("view:" + page))) as KeptView | undefined;
      return v && typeof v.x === "number" && typeof v.y === "number" && typeof v.zoom === "number" ? v : null;
    },
    async forgetPages(pages) {
      if (pages.length === 0) return [];
      const gone = new Set(pages);
      const tx = db.transaction(["ink", "outbox", "meta"], "readwrite");
      const outbox = tx.objectStore("outbox");
      const mine = ((await done(outbox.getAll())) as OutboxEntry[]).filter((e) => gone.has(e.page));
      for (const e of mine) outbox.delete(e.key);
      for (const p of gone) {
        tx.objectStore("ink").delete(IDBKeyRange.bound([p, ""], [p, LAST]));
        tx.objectStore("meta").delete("cursor:" + p);
        tx.objectStore("meta").delete("view:" + p);
      }
      await finished(tx);
      return unsentOn(mine, gone);
    },
    async dropOutbox(keys) {
      const real = keys.filter((k) => k > 0);
      if (real.length === 0) return;
      const tx = db.transaction("outbox", "readwrite");
      for (const k of real) tx.objectStore("outbox").delete(k);
      await finished(tx);
    },
    async refuseOutbox(key, reason) {
      if (key <= 0) return;
      const tx = db.transaction("outbox", "readwrite");
      const store = tx.objectStore("outbox");
      const e = (await done(store.get(key))) as OutboxEntry | undefined;
      if (e) store.put({ ...e, refused: reason });
      await finished(tx);
    },
  };
}
