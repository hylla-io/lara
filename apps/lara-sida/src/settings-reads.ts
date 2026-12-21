/**
 * The settings every device shares, as this page holds them: the server's newest answer, with this page's own changes
 * over it for as long as that answer may not have them. GET and PUT /api/settings both answer with all the settings, so
 * an answer asked for before a change (the first read of a page still opening, or the answer of the change before)
 * would put the change back; here the change stays over it until an answer asked for after it was acknowledged.
 * Plain logic: no network.
 */
import { type Settings, type SettingsPatch, withSettingsPatch } from "./canvas-api.ts";

interface Change {
  readonly asked: number;
  readonly patch: SettingsPatch;
  /** When the server said it has it; null until then. */
  acknowledged: number | null;
}

export class SettingsReads {
  #base: Settings;
  #now = 0;
  #used = 0;
  #changes: Change[] = [];

  constructor(first: Settings) {
    this.#base = first;
  }

  /** The settings as this page shows them. */
  get now(): Settings {
    return this.#changes.reduce((s, c) => withSettingsPatch(s, c.patch), this.#base);
  }

  /** A read is asked for now: what answered() takes with its answer. */
  ask(): number {
    return ++this.#now;
  }

  /** A change made here holds at once: what answered() or drop() takes with its answer. */
  change(patch: SettingsPatch): number {
    const asked = ++this.#now;
    this.#changes.push({ asked, patch, acknowledged: null });
    return asked;
  }

  /** The server's answer to a read or a change. */
  answered(asked: number, settings: Settings): void {
    const mine = this.#changes.find((c) => c.asked === asked);
    if (mine !== undefined) mine.acknowledged = ++this.#now;
    if (asked < this.#used) return;
    this.#used = asked;
    this.#base = settings;
    // An answer asked for after a change was acknowledged has it, and what other devices made of it since.
    this.#changes = this.#changes.filter((c) => c.acknowledged === null || c.acknowledged > asked);
  }

  /** A change that is not kept after all: the settings are as they were without it. */
  drop(asked: number): void {
    this.#changes = this.#changes.filter((c) => c.asked !== asked);
  }
}
