/**
 * The page's keeping of ink, as plain logic. Every Board operation is handed to the device at
 * once, in the task that made it: the store's write starts before any timer or idle callback can
 * run, so a stroke lifted just before a reload or a tab close is already in IndexedDB's queue.
 * The thinning for storage comes after, in idle time, as a replace. One operation that fails is
 * counted and shown, and never stops the ones after it. The page gives the idle scheduler; the
 * tests give a fake one that runs nothing until told.
 */
import type { Op, ThinLevel } from "lara-yta";

/** The part of DeviceInk the keeper uses. */
export interface KeepingDevice {
  keepNow(op: Op): Promise<void>;
  thinKept(level: ThinLevel): Promise<void>;
  readonly waitingToThin: boolean;
  leave(): void;
}

export interface KeeperOptions {
  /** The level the settings name, read when thinning. */
  readonly level: () => ThinLevel;
  /** Runs `fn` in idle time (requestIdleCallback, or a short timer where there is none). */
  readonly idle: (fn: () => void) => void;
  /** Something the sync mark shows changed: a keep done, or one failed. */
  readonly changed?: () => void;
}

export class InkKeeper {
  readonly #o: KeeperOptions;
  #device: KeepingDevice | null = null;
  /** Operations made before the device's store opened, in order. */
  readonly #waiting: Op[] = [];
  #thinQueued = false;
  /** Operations that could not be kept (each counted once); shown as "could not keep N". */
  failed = 0;

  constructor(options: KeeperOptions) {
    this.#o = options;
  }

  /** The device's store is open: what waited for it is handed over now, in order. */
  attach(device: KeepingDevice): void {
    this.#device = device;
    for (const op of this.#waiting.splice(0)) this.#start(device, op);
  }

  /** Operations not yet handed to a device: made before its store opened. */
  get unhanded(): number {
    return this.#waiting.length;
  }

  /** Hands one operation over now; the store's write starts before this returns. */
  hand(op: Op): void {
    const d = this.#device;
    if (!d) {
      this.#waiting.push(op);
      return;
    }
    this.#start(d, op);
  }

  /**
   * The page is going away (pagehide, or hidden): anything not handed over is started now,
   * synchronously, and the device sends what is unsent once more with keepalive.
   */
  leave(): void {
    const d = this.#device;
    if (!d) return;
    for (const op of this.#waiting.splice(0)) this.#start(d, op);
    try {
      d.leave();
    } catch {
      // A last send that could not start: the outbox still holds every change for the next visit.
    }
  }

  #start(d: KeepingDevice, op: Op): void {
    let kept: Promise<void>;
    try {
      kept = d.keepNow(op);
    } catch (e) {
      kept = Promise.reject(e);
    }
    kept.then(
      () => this.#o.changed?.(),
      () => this.#fail(),
    );
    this.#queueThin();
  }

  #fail(): void {
    this.failed += 1;
    this.#o.changed?.();
  }

  #queueThin(): void {
    if (this.#thinQueued) return;
    this.#thinQueued = true;
    this.#o.idle(() => this.#thin());
  }

  #thin(): void {
    this.#thinQueued = false;
    const d = this.#device;
    if (!d) return;
    let done: Promise<void>;
    try {
      done = d.thinKept(this.#o.level());
    } catch (e) {
      done = Promise.reject(e);
    }
    done.then(
      () => {
        this.#o.changed?.();
        // Strokes written while this ran are thinned in the next idle time.
        if (d.waitingToThin) this.#queueThin();
      },
      () => this.#fail(),
    );
  }
}
