/**
 * What this device keeps for itself, never synced: the choices made "Only on this device" (Settings › Models, Settings ›
 * Speech, the notebook's paper for new pages). In a plain browser they are in localStorage. Inside ro (an applet page,
 * where window.appletHost has request and kv) they are in the host's kv (BRIDGE.md: kv.get, kv.set, kv.delete), which
 * ro keeps for this applet on this device; a value an older page left in localStorage is moved there once.
 *
 * The kv answers later, so a key is load()ed first (once; the page awaits it before it shows or sends the choice) and
 * then read at once with get(). set() writes through and says whether the device kept it.
 */

/** The host's kv, as the door gives it (values are JSON; this file keeps strings). */
export interface KvLike {
  get(key: string): Promise<unknown>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<boolean>;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface DeviceKeep {
  /** Reads a key into memory (inside ro, from the kv; once). Resolves its value. */
  load(key: string): Promise<string | null>;
  /** The value now: localStorage in a browser; inside ro, what load() read and set() wrote (null before load). */
  get(key: string): string | null;
  /** Keeps the value (null forgets it); false when the device could not keep it, and then nothing changed. */
  set(key: string, value: string | null): Promise<boolean>;
  /** Where the values are kept, for a test and for the words a page says. */
  where(): "kv" | "local";
}

export interface DeviceKeepDeps {
  /** The host's kv inside ro, else null; asked at each call, so a page that gets its host late still finds it. */
  readonly kv: () => KvLike | null;
  readonly local: () => StorageLike | null;
}

export function createDeviceKeep(deps: DeviceKeepDeps): DeviceKeep {
  const memory = new Map<string, string | null>();
  const loading = new Map<string, Promise<string | null>>();
  const local = {
    get(key: string): string | null {
      try {
        return deps.local()?.getItem(key) ?? null;
      } catch {
        return null;
      }
    },
    set(key: string, value: string | null): boolean {
      try {
        const s = deps.local();
        if (s === null) return false;
        if (value === null) s.removeItem(key);
        else s.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    },
  };

  const fromKv = async (kv: KvLike, key: string): Promise<string | null> => {
    let kept: unknown = null;
    try {
      kept = await kv.get(key);
    } catch {
      kept = null;
    }
    if (typeof kept === "string") return kept;
    // An older page kept it in this web view's localStorage: moved to the kv once, then taken out of localStorage.
    const old = local.get(key);
    if (old === null) return null;
    try {
      await kv.set(key, old);
      local.set(key, null);
    } catch {
      // Kept where it was; read from memory for now, moved on a later load.
    }
    return old;
  };

  return {
    load(key) {
      const kv = deps.kv();
      if (kv === null) return Promise.resolve(local.get(key));
      let p = loading.get(key);
      if (p === undefined) {
        p = fromKv(kv, key).then((v) => {
          // A set() that came first wins over what was read.
          if (!memory.has(key)) memory.set(key, v);
          return memory.get(key) ?? null;
        });
        loading.set(key, p);
      }
      return p;
    },
    get(key) {
      return deps.kv() === null ? local.get(key) : (memory.get(key) ?? null);
    },
    async set(key, value) {
      const kv = deps.kv();
      if (kv === null) return local.set(key, value);
      try {
        if (value === null) await kv.delete(key);
        else await kv.set(key, value);
      } catch {
        return false;
      }
      memory.set(key, value);
      return true;
    },
    where: () => (deps.kv() === null ? "local" : "kv"),
  };
}

/** The host's kv when this page is an applet (the door has request and kv), else null. */
export function hostKv(scope: unknown): KvLike | null {
  const h = (scope as { appletHost?: { request?: unknown; kv?: unknown } } | null | undefined)?.appletHost;
  if (typeof h !== "object" || h === null || typeof h.request !== "function") return null;
  const kv = h.kv as Partial<KvLike> | undefined;
  return kv !== undefined && typeof kv.get === "function" && typeof kv.set === "function" && typeof kv.delete === "function" ? (kv as KvLike) : null;
}

/** The page's one keeper. */
export const deviceKeep: DeviceKeep = createDeviceKeep({
  kv: () => hostKv(globalThis),
  local: () => {
    try {
      return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
    } catch {
      return null;
    }
  },
});
