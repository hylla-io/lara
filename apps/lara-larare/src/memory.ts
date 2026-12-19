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

// The notes on disk (fileNotesStore, notesPath) are in memory-file.ts: a page has no files.
