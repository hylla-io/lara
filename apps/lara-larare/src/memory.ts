import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { NOTE_KINDS, type NoteKind } from "./blocks.ts";

/**
 * What the tutor keeps about one learner, as data he can read, edit and delete: misconceptions
 * seen, explanations that worked, preferences he stated. Nothing else is kept between sessions.
 */
export interface Note {
  id: string;
  kind: NoteKind;
  text: string;
  conceptId?: string;
  /** ms since the epoch. */
  at: number;
  /** Who wrote it: the tutor through a remember block, or the person by hand. */
  by: "tutor" | "person";
}

export interface Notes {
  format: "lara-tutor-notes";
  version: 1;
  learner: string;
  /** The number of the next note id. */
  next: number;
  notes: Note[];
}

export const MAX_NOTE_CHARS = 400;
export const MAX_NOTES = 200;

export function emptyNotes(learner: string): Notes {
  return { format: "lara-tutor-notes", version: 1, learner, next: 1, notes: [] };
}

export type NotesResult = { ok: true; notes: Notes; note?: Note } | { ok: false; error: string };

function clean(text: string): string | null {
  const t = text.trim();
  return t === "" || t.length > MAX_NOTE_CHARS ? null : t;
}

/**
 * Adds a note. When the book is full, the oldest note the tutor wrote goes; a note the person
 * wrote is never dropped for room, so a book full of his own notes refuses a tutor note.
 */
export function addNote(notes: Notes, input: { kind: NoteKind; text: string; conceptId?: string; at: number; by: Note["by"] }): NotesResult {
  const text = clean(input.text);
  if (text === null) return { ok: false, error: `a note needs 1 to ${MAX_NOTE_CHARS} characters` };
  if (!NOTE_KINDS.includes(input.kind)) return { ok: false, error: "unknown note kind" };
  let list = notes.notes;
  if (list.length >= MAX_NOTES) {
    const oldest = list.findIndex((n) => n.by === "tutor");
    if (oldest < 0) return { ok: false, error: "the notes are full of notes he wrote" };
    list = list.filter((_, i) => i !== oldest);
  }
  const note: Note = { id: `n${notes.next}`, kind: input.kind, text, at: input.at, by: input.by, ...(input.conceptId !== undefined ? { conceptId: input.conceptId } : {}) };
  return { ok: true, notes: { ...notes, next: notes.next + 1, notes: [...list, note] }, note };
}

/** Changes a note's text or kind; the note then counts as his. */
export function editNote(notes: Notes, id: string, change: { text?: string; kind?: NoteKind }): NotesResult {
  const at = notes.notes.findIndex((n) => n.id === id);
  if (at < 0) return { ok: false, error: `no note ${id}` };
  const old = notes.notes[at]!;
  const text = change.text === undefined ? old.text : clean(change.text);
  if (text === null) return { ok: false, error: `a note needs 1 to ${MAX_NOTE_CHARS} characters` };
  if (change.kind !== undefined && !NOTE_KINDS.includes(change.kind)) return { ok: false, error: "unknown note kind" };
  const note: Note = { ...old, text, kind: change.kind ?? old.kind, by: "person" };
  return { ok: true, notes: { ...notes, notes: notes.notes.map((n, i) => (i === at ? note : n)) }, note };
}

export function deleteNote(notes: Notes, id: string): NotesResult {
  if (!notes.notes.some((n) => n.id === id)) return { ok: false, error: `no note ${id}` };
  return { ok: true, notes: { ...notes, notes: notes.notes.filter((n) => n.id !== id) } };
}

/** Reads stored notes, refusing anything that is not a notes file for this learner. */
export function parseNotes(value: unknown, learner: string): NotesResult {
  const v = value as Partial<Notes> | null;
  if (typeof v !== "object" || v === null || v.format !== "lara-tutor-notes" || v.version !== 1) return { ok: false, error: "not a tutor notes file" };
  if (v.learner !== learner) return { ok: false, error: "the notes are for another learner" };
  if (typeof v.next !== "number" || !Number.isInteger(v.next) || !Array.isArray(v.notes)) return { ok: false, error: "the notes file is damaged" };
  if (v.notes.length > MAX_NOTES) return { ok: false, error: `the notes file holds more than ${MAX_NOTES} notes` };
  for (const n of v.notes as unknown[]) {
    const x = n as Partial<Note> | null;
    const good =
      typeof x === "object" && x !== null && typeof x.id === "string" && NOTE_KINDS.includes(x.kind as NoteKind) &&
      typeof x.text === "string" && typeof x.at === "number" && (x.by === "tutor" || x.by === "person") &&
      (x.conceptId === undefined || typeof x.conceptId === "string");
    if (!good) return { ok: false, error: "a note in the file is damaged" };
    // The same caps addNote and editNote keep hold on a loaded file too.
    if (x.text!.trim() === "" || x.text!.length > MAX_NOTE_CHARS) return { ok: false, error: `a note in the file is not 1 to ${MAX_NOTE_CHARS} characters` };
  }
  return { ok: true, notes: v as Notes };
}

/** Where notes live. */
export interface NotesStore {
  read(learner: string): Promise<Notes>;
  write(notes: Notes): Promise<void>;
}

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

/** A store in memory, for tests and for a session that keeps no notes on disk. */
export function memoryNotesStore(): NotesStore & { readonly saved: ReadonlyMap<string, Notes> } {
  const saved = new Map<string, Notes>();
  return {
    saved,
    async read(learner) {
      return saved.get(learner) ?? emptyNotes(learner);
    },
    async write(notes) {
      saved.set(notes.learner, notes);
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
