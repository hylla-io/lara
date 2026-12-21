/**
 * The changes of the shared settings on their way to the Mac: PUT /api/settings, one at a time and in the order they were
 * made, so the Mac ends with the newest. A change made before the Mac has answered GET /api/settings (the page still
 * opening, or the Mac away) is kept on this device and sent, once, when it has, on a later visit too.
 * Plain logic: the PUT and the device's keeping are given.
 */
import { parseSettings, type Settings, type SettingsPatch } from "./canvas-api.ts";
import type { Answer } from "./dom.ts";
import { writeLine } from "./fresh-reads.ts";
import type { SettingsReads } from "./settings-reads.ts";

interface Save {
  /** The change as SettingsReads counts it. */
  readonly change: number;
  readonly patch: SettingsPatch;
}

export interface SettingsSavesDeps {
  readonly reads: SettingsReads;
  put(patch: SettingsPatch): Promise<Answer>;
  /** What SettingsReads says may have changed. */
  changed(): void;
  /** Keeps the changes not sent yet on this device. */
  keep(unsent: readonly SettingsPatch[]): void;
  /** The Mac answered and did not keep a change; it holds on this device. */
  notKept(): void;
}

const good = (a: Answer): boolean => a.status !== null && a.status >= 200 && a.status < 300;

/** Two patches as one, the second over the first. */
export function mergePatches(a: SettingsPatch, b: SettingsPatch): SettingsPatch {
  const out: Record<string, unknown> = { ...a };
  for (const [k, v] of Object.entries(b)) {
    const had = out[k];
    out[k] = typeof v === "object" && v !== null && typeof had === "object" && had !== null ? { ...had, ...v } : v;
  }
  return out as SettingsPatch;
}

/** The kept changes read back; anything else reads as none. */
export function parseUnsent(text: string | null): SettingsPatch[] {
  try {
    const v = JSON.parse(text ?? "[]") as unknown;
    return Array.isArray(v) ? v.filter((p): p is SettingsPatch => typeof p === "object" && p !== null && !Array.isArray(p)) : [];
  } catch {
    return [];
  }
}

export class SettingsSaves {
  readonly #deps: SettingsSavesDeps;
  readonly #line;
  /** Changes that wait for the Mac's next answer, oldest first; one being sent stays until it is answered. */
  #unsent: Save[];
  #reached = false;

  constructor(deps: SettingsSavesDeps, unsent: readonly SettingsPatch[] = []) {
    this.#deps = deps;
    this.#unsent = unsent.map((patch) => ({ change: deps.reads.change(patch), patch }));
    // Its turn come after the Mac went away: not sent, so it goes with the ones before it, in order.
    this.#line = writeLine<Save, Answer>((s) => (this.#reached ? deps.put(s.patch) : Promise.resolve({ status: null, body: null })));
  }

  /** The Mac has answered with its settings, and takes changes. */
  get reached(): boolean {
    return this.#reached;
  }

  /** A change made here: it holds at once, and goes to the Mac now or when it is reached. Resolves once that is settled. */
  async save(patch: SettingsPatch): Promise<void> {
    const s = { change: this.#deps.reads.change(patch), patch };
    this.#deps.changed();
    if (this.#reached) return this.#send(s);
    this.#wait([...this.#unsent, s]);
  }

  /** A change that holds only if the Mac keeps it: whether it did. */
  async ask(patch: SettingsPatch): Promise<boolean> {
    if (!this.#reached) return false;
    const s = { change: this.#deps.reads.change(patch), patch };
    this.#deps.changed();
    const answer = await this.#line.send(s);
    const kept = answer === null || good(answer);
    if (answer !== null && kept) this.#deps.reads.answered(s.change, parseSettings(answer.body));
    if (!kept) this.#deps.reads.drop(s.change);
    this.#deps.changed();
    return kept;
  }

  /** The Mac's settings, asked for at `asked` (SettingsReads.ask): the changes that waited for them are sent. */
  took(asked: number, settings: Settings): void {
    this.#deps.reads.answered(asked, settings);
    this.#reached = true;
    this.#deps.changed();
    for (const s of this.#unsent) void this.#send(s);
  }

  /** The page goes away: the changes whose turn has not come, as one, to be sent now; null when there are none. */
  leave(): SettingsPatch | null {
    const left = this.#line.leave();
    if (this.#unsent.some((s) => left.includes(s))) this.#wait(this.#unsent.filter((s) => !left.includes(s)));
    return left.reduce<SettingsPatch | null>((all, s) => (all === null ? s.patch : mergePatches(all, s.patch)), null);
  }

  #wait(unsent: Save[]): void {
    this.#unsent = unsent;
    this.#deps.keep(unsent.map((s) => s.patch));
  }

  async #send(s: Save): Promise<void> {
    const waited = this.#unsent.includes(s);
    const answer = await this.#line.send(s);
    // The Mac went away again: what waited for it waits on.
    if (answer !== null && answer.status === null && (waited || !this.#reached)) {
      this.#reached = false;
      if (!waited) this.#wait([...this.#unsent, s]);
      return;
    }
    if (waited) this.#wait(this.#unsent.filter((x) => x !== s));
    if (answer === null) return;
    if (!good(answer)) return this.#deps.notKept();
    this.#deps.reads.answered(s.change, parseSettings(answer.body));
    this.#deps.changed();
  }
}
