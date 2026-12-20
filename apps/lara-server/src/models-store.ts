/**
 * The person's model choices on the Mac: one small JSON file in the data folder (models.json, written
 * whole and atomically, mode 0600, holding ids and provider slugs only, never a key), and the same
 * change as a settings.set entry in the shared log, so every device sees it.
 *
 * Which is newer wins: a change made on another device arrives through the log and is taken over
 * into the file; a change saved here is in both at once.
 */
import { applyModelsPatch, KIND_SETTINGS_SET, type ModelChoices, type ModelsPatch, readModelChoices, readModelsPatch } from "lara-delat";
import type { TextFile } from "./files.ts";

export const MODELS_FILE = "models.json";

export interface ModelsStore {
  /** The saved choices; {} when none. */
  get(): Promise<ModelChoices>;
  /** Saves a checked patch here and in the log; returns the choices after it. */
  patch(patch: ModelsPatch): Promise<ModelChoices>;
}

/** The log entries the store reads: settings.set entries in arrival order. */
export interface LoggedSetting {
  readonly entry: { readonly kind: string; readonly time: number; readonly payload: unknown };
}

export interface ModelsStoreDeps {
  readonly file: TextFile;
  /** The settings.set entries of the log, in arrival order. */
  readonly settingsEntries: () => Promise<readonly LoggedSetting[]>;
  /** Appends one settings.set with this models patch (the canvas store's patchSettings). */
  readonly appendToLog: (patch: ModelsPatch) => Promise<unknown>;
  readonly now: () => number;
}

interface Kept {
  readonly at: number;
  readonly models: ModelChoices;
}

function readKept(text: string | null): Kept {
  if (text === null) return { at: 0, models: {} };
  try {
    const v = JSON.parse(text) as { v?: unknown; at?: unknown; models?: unknown };
    if (v.v !== 1 || typeof v.at !== "number" || !Number.isFinite(v.at)) return { at: 0, models: {} };
    return { at: v.at, models: readModelChoices(v.models) };
  } catch {
    return { at: 0, models: {} };
  }
}

/** The models patches of the log folded in arrival order, and the time of the last; null when there is none. */
export function foldLoggedModels(entries: readonly LoggedSetting[]): Kept | null {
  let models: ModelChoices = {};
  let at = -1;
  for (const { entry } of entries) {
    if (entry.kind !== KIND_SETTINGS_SET) continue;
    const p = entry.payload as { patch?: { models?: unknown } } | null;
    if (p?.patch?.models === undefined) continue;
    try {
      models = applyModelsPatch(models, readModelsPatch(p.patch.models, "models"));
      at = Math.max(at, entry.time);
    } catch {
      // A models part that does not read changes nothing; the rest still apply.
    }
  }
  return at < 0 ? null : { at, models };
}

export function createModelsStore(deps: ModelsStoreDeps): ModelsStore {
  const save = (kept: Kept): Promise<void> => deps.file.write(JSON.stringify({ v: 1, at: kept.at, models: kept.models }, null, 2) + "\n");
  // One change at a time, so two saves never write over each other.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = queue.then(work, work);
    queue = run.catch(() => undefined);
    return run;
  };
  const current = async (): Promise<Kept> => {
    const kept = readKept(await deps.file.read());
    const logged = foldLoggedModels(await deps.settingsEntries());
    if (logged === null || logged.at <= kept.at) return kept;
    // A newer change came from another device: it is kept here too.
    await save(logged);
    return logged;
  };
  return {
    get: () => serial(async () => (await current()).models),
    patch: (patch) =>
      serial(async () => {
        const before = await current();
        const next: Kept = { at: Math.max(deps.now(), before.at + 1), models: applyModelsPatch(before.models, patch) };
        await save(next);
        await deps.appendToLog(patch);
        return next.models;
      }),
  };
}
