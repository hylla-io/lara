import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { emptyNotes, type Notes, type NotesStore, parseNotes } from "./memory.ts";

/** File access for fileNotesStore; tests pass a fake. */
export interface NotesFiles {
  /** The text, or null when the file does not exist. */
  read(path: string): Promise<string | null>;
  /** Writes the whole file, making folders as needed. */
  write(path: string, text: string): Promise<void>;
}

const LEARNER = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** The one path a learner's notes may have: inside the data folder, under tutor/. */
export function notesPath(dataDir: string, learner: string): string {
  if (!LEARNER.test(learner)) throw new Error("a learner id is 1 to 40 lower-case letters, digits or hyphens");
  if (!isAbsolute(dataDir)) throw new Error("the data folder must be an absolute path");
  const root = resolve(dataDir);
  const path = resolve(join(root, "tutor", `${learner}.notes.json`));
  const rel = relative(root, path);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("the notes path left the data folder");
  return path;
}

/**
 * Notes as one JSON file per learner in <dataDir>/tutor/. The learner id is checked so no path
 * can leave the data folder; a missing file reads as empty notes; a damaged one is refused, not
 * overwritten.
 */
export function fileNotesStore(options: { dataDir: string; files?: NotesFiles }): NotesStore {
  const files = options.files ?? bunFiles;
  return {
    async read(learner) {
      const text = await files.read(notesPath(options.dataDir, learner));
      if (text === null) return emptyNotes(learner);
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        throw new Error("the notes file is not JSON");
      }
      const r = parseNotes(value, learner);
      if (!r.ok) throw new Error(r.error);
      return r.notes;
    },
    async write(notes) {
      await files.write(notesPath(options.dataDir, notes.learner), `${JSON.stringify(notes, null, 2)}\n`);
    },
  };
}

const bunFiles: NotesFiles = {
  async read(path) {
    const f = Bun.file(path);
    return (await f.exists()) ? f.text() : null;
  },
  async write(path, text) {
    await mkdir(dirname(path), { recursive: true });
    // Written beside, then renamed, so a crash leaves the old notes whole.
    const tmp = `${path}.tmp`;
    try {
      await Bun.write(tmp, text);
      await rename(tmp, path);
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
  },
};
