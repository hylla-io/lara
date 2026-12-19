import { describe, expect, test } from "bun:test";
import { addNote, deleteNote, editNote, emptyNotes, MAX_NOTES, type Notes, parseNotes } from "./memory.ts";
import { fileNotesStore, type NotesFiles, notesPath } from "./memory-file.ts";

const ok = (r: ReturnType<typeof addNote>): Notes => {
  if (!r.ok) throw new Error(r.error);
  return r.notes;
};

describe("notes as data", () => {
  test("add, edit and delete; an edited note counts as his", () => {
    let n = ok(addNote(emptyNotes("me"), { kind: "misconception", text: " Thinks sin(a+b) = sin a + sin b ", at: 5, by: "tutor", conceptId: "c" }));
    expect(n.notes).toEqual([{ id: "n1", kind: "misconception", text: "Thinks sin(a+b) = sin a + sin b", at: 5, by: "tutor", conceptId: "c" }]);
    n = ok(editNote(n, "n1", { text: "Mixed up the sum rule once." }));
    expect(n.notes[0]).toMatchObject({ text: "Mixed up the sum rule once.", by: "person" });
    n = ok(deleteNote(n, "n1"));
    expect(n.notes).toEqual([]);
    expect(ok(addNote(n, { kind: "worked", text: "x", at: 6, by: "tutor" })).notes[0]!.id).toBe("n2");
  });

  test("refuses empty or long text, and a missing id", () => {
    expect(addNote(emptyNotes("me"), { kind: "worked", text: "  ", at: 0, by: "tutor" }).ok).toBe(false);
    expect(addNote(emptyNotes("me"), { kind: "worked", text: "x".repeat(401), at: 0, by: "tutor" }).ok).toBe(false);
    expect(editNote(emptyNotes("me"), "n9", { text: "y" }).ok).toBe(false);
    expect(deleteNote(emptyNotes("me"), "n9").ok).toBe(false);
  });

  test("when full, the oldest tutor note goes; his own notes are never dropped", () => {
    let n = emptyNotes("me");
    n = ok(addNote(n, { kind: "preference", text: "mine", at: 0, by: "person" }));
    for (let i = 1; i < MAX_NOTES; i++) n = ok(addNote(n, { kind: "worked", text: `t${i}`, at: i, by: "tutor" }));
    n = ok(addNote(n, { kind: "worked", text: "newest", at: 999, by: "tutor" }));
    expect(n.notes.length).toBe(MAX_NOTES);
    expect(n.notes[0]!.text).toBe("mine");
    expect(n.notes.some((x) => x.text === "t1")).toBe(false);
    const allHis = { ...emptyNotes("me"), notes: Array.from({ length: MAX_NOTES }, (_, i) => ({ id: `h${i}`, kind: "preference" as const, text: "x", at: i, by: "person" as const })) };
    expect(addNote(allHis, { kind: "worked", text: "x", at: 0, by: "tutor" }).ok).toBe(false);
  });

  test("parseNotes refuses another learner's notes and damaged notes", () => {
    expect(parseNotes(emptyNotes("you"), "me").ok).toBe(false);
    expect(parseNotes({ ...emptyNotes("me"), notes: [{ id: 1 }] }, "me").ok).toBe(false);
    expect(parseNotes(JSON.parse(JSON.stringify(emptyNotes("me"))), "me").ok).toBe(true);
  });
});

describe("the notes file", () => {
  test("lives only inside the data folder", () => {
    expect(notesPath("/data/lara", "me")).toBe("/data/lara/tutor/me.notes.json");
    for (const bad of ["../x", "a/b", "ME", "", ".hidden", "x".repeat(41)]) expect(() => notesPath("/data/lara", bad)).toThrow();
    expect(() => notesPath("relative/dir", "me")).toThrow("absolute");
  });

  test("reads empty when missing, writes and reads back, refuses a damaged file", async () => {
    const disk = new Map<string, string>();
    const files: NotesFiles = { read: async (p) => disk.get(p) ?? null, write: async (p, t) => void disk.set(p, t) };
    const store = fileNotesStore({ dataDir: "/data/lara", files });
    expect(await store.read("me")).toEqual(emptyNotes("me"));
    const n = ok(addNote(emptyNotes("me"), { kind: "preference", text: "Short answers.", at: 1, by: "person" }));
    await store.write(n);
    expect([...disk.keys()]).toEqual(["/data/lara/tutor/me.notes.json"]);
    expect(await store.read("me")).toEqual(n);
    disk.set("/data/lara/tutor/me.notes.json", "{not json");
    await expect(store.read("me")).rejects.toThrow("not JSON");
  });
});
