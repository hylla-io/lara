import { expect, test } from "bun:test";
import { DEFAULT_PROJECT } from "parm";
import type { SearchHit } from "./canvas-api.ts";
import {
  ALL, BIN_PAGE, binIntro, binSlice, changedWords, showMoreWords, isBlankNote, newNoteTitle, chosenWords, compareNotes, emptyWords, foundWords, gridMove, libraryHref, needsThumb, type Note, noteCounts, noteHref, noteName, notesOf, parseLibrary, parseViewPrefs, placeName, placeOf, searchNotes,
  continueOf, parseDevices, purgeFailWords, purgeWords, shelfList, shelfOf, sideProjects, stillShown, titleMatches, toggled, unusedFirstPage, viewPrefsText, wordsOf,
} from "./library-data.ts";
import { parseProjects } from "./projects-data.ts";

const SHA = "a".repeat(64);
const note = (id: string, o: Partial<Note> = {}): Note => ({ id, title: id.toUpperCase(), created: 0, updated: 0, strokes: 0, project: DEFAULT_PROJECT, pinned: false, thumb: null, ...o });

const projects = parseProjects({
  v: 1,
  projects: [
    { id: "notes", name: "Notes", order: "M", default: true, created: 1, active: 1 },
    { id: "math", name: "Math", colour: "blue", order: "N", created: 2, active: 2 },
    { id: "old", name: "Old", order: "O", archived: true, created: 3, active: 3 },
  ],
  removed: [],
  placed: { "page:b": "math" },
  items: { "page:a": "notes", "page:b": "math" },
  pins: {},
  counts: {},
  heads: {},
  conflicts: [],
  overLimit: false,
  cursor: "1.2",
})!;

test("view choices read back as kept; anything else is tiles by last changed", () => {
  for (const [text, want] of [
    [null, { layout: "tiles", sort: "changed" }],
    ["{", { layout: "tiles", sort: "changed" }],
    ['{"layout":"list","sort":"name"}', { layout: "list", sort: "name" }],
    ['{"layout":"grid","sort":"size"}', { layout: "tiles", sort: "changed" }],
  ] as const) expect(parseViewPrefs(text)).toEqual(want);
  expect(parseViewPrefs(viewPrefsText({ layout: "list", sort: "created" }))).toEqual({ layout: "list", sort: "created" });
});

test("addresses: a note opens in the notebook as old links did; the Library names its project", () => {
  expect(noteHref("p1")).toBe("/?page=p1");
  expect(libraryHref()).toBe("/");
  expect(libraryHref({ project: ALL })).toBe("/");
  expect(libraryHref({ project: "math" })).toBe("/?project=math");
  expect(libraryHref({ from: "p 1" })).toBe("/?from=p+1");
});

test("the library answer is read; a bad preview is left out", () => {
  const got = parseLibrary({ v: 1, thumbs: { p1: { blob: SHA, width: 480, height: 360, paper: "auto", strokes: 3 }, p2: { blob: "x" } }, pins: ["p1", 3] });
  expect([...got.thumbs.keys()]).toEqual(["p1"]);
  expect(got.pins).toEqual(["p1"]);
  expect(parseLibrary(null).thumbs.size).toBe(0);
});

test("notes take their project, pin and preview; a preview is redrawn when the ink count moved", () => {
  const pages = [
    { id: "a", title: "", created: 1, updated: 5, strokes: 2 },
    { id: "b", title: " Calc ", created: 2, updated: 4, strokes: 3 },
  ];
  const notes = notesOf(pages, projects, { thumbs: new Map([["a", { blob: SHA, width: 1, height: 1, paper: "auto", strokes: 2 }]]), pins: ["b"] });
  expect(notes.map((n) => [n.id, n.title, n.project, n.pinned, n.thumb !== null])).toEqual([
    ["a", "Untitled", "notes", false, true],
    ["b", "Calc", "math", true, false],
  ]);
  expect(notes.map(needsThumb)).toEqual([false, true]);
  expect(needsThumb({ strokes: 5, thumb: { blob: SHA, width: 1, height: 1, paper: "auto", strokes: 2 } })).toBe(true);
  expect(notesOf(pages, null, { thumbs: new Map(), pins: [] }).map((n) => n.project)).toEqual(["notes", "notes"]);
  expect(noteName("  ")).toBe("Untitled");
});

test("the Mac's first page shows only once it is used: a fresh Library holds no note", () => {
  const made = { id: "p1", title: "Page 1", created: 100, updated: 100, strokes: 0 };
  const cases: [string, typeof made, boolean][] = [
    ["as the Mac made it", made, true],
    ["written on", { ...made, strokes: 2, updated: 300 }, false],
    ["written on, then all rubbed out", { ...made, updated: 300 }, false],
    ["renamed", { ...made, title: "Limits", updated: 300 }, false],
    ["named Page 1 by the person, with ink", { ...made, strokes: 1 }, false],
    ["another page, empty, named Page 1", { ...made, id: "p2" }, false],
  ];
  for (const [what, page, hidden] of cases) expect([what, unusedFirstPage(page)]).toEqual([what, hidden]);
  const lib = { thumbs: new Map(), pins: [] };
  expect(notesOf([made], null, lib)).toEqual([]);
  expect(notesOf([made, { id: "q", title: "Mine", created: 1, updated: 1, strokes: 0 }], null, lib).map((n) => n.id)).toEqual(["q"]);
  expect(notesOf([{ ...made, strokes: 1, updated: 200 }], null, lib).map((n) => n.title)).toEqual(["Page 1"]);
});

test("sorting: last changed, date made, name (numbers in order)", () => {
  const ns = [note("n2", { title: "Week 10", created: 3, updated: 1 }), note("n1", { title: "Week 2", created: 1, updated: 9 }), note("n3", { title: "algebra", created: 2, updated: 5 })];
  const ids = (s: Parameters<typeof compareNotes>[0]) => [...ns].sort(compareNotes(s)).map((n) => n.id);
  expect(ids("changed")).toEqual(["n1", "n3", "n2"]);
  expect(ids("created")).toEqual(["n2", "n3", "n1"]);
  expect(ids("name")).toEqual(["n3", "n1", "n2"]);
});

test("the shelf: the note to continue first, then pinned, then the rest; each note once", () => {
  const ns = [note("a", { updated: 1 }), note("b", { updated: 5, pinned: true }), note("c", { updated: 9 }), note("d", { updated: 7, project: "math" }), note("e", { updated: 3, pinned: true })];
  const all = shelfOf(ns, ALL, "changed", "a");
  expect(all.next?.id).toBe("a");
  expect(all.rest.map((n) => n.id)).toEqual(["b", "e", "c", "d"]);
  expect(shelfList(all).map((n) => n.id)).toEqual(["a", "b", "e", "c", "d"]);
  // The last note is in another project: no Continue here.
  const math = shelfOf(ns, "math", "changed", "a");
  expect(math.next).toBeNull();
  expect(math.rest.map((n) => n.id)).toEqual(["d"]);
  expect(shelfOf(ns, ALL, "changed", null).next).toBeNull();
  expect(shelfOf(ns, ALL, "changed", "gone").next).toBeNull();
  const counts = noteCounts(ns);
  expect([counts.get(ALL), counts.get("notes"), counts.get("math")]).toEqual([5, 4, 1]);
});

test("a new note is named by its day until the person names it", () => {
  expect(newNoteTitle(new Date(2026, 11, 20), "en-GB")).toBe("Note 20 Dec");
});

test("words: counts, empty views, chosen, found", () => {
  expect(emptyWords("Math")).toBe("No notes in Math yet. New note starts one here.");
  expect(emptyWords(null)).toBe("No notes yet. New note starts one.");
  expect(chosenWords(0)).toBe("Choose notes");
  expect(chosenWords(2)).toBe("2 notes chosen");
  expect(foundWords(0, " zz ")).toBe("No note has \u201czz\u201d in its name or its converted text.");
  expect(foundWords(1, "x")).toBe("1 note found.");
});

test("when a note changed, in plain words", () => {
  const now = new Date(2026, 11, 20, 15, 0).getTime();
  const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
  const date = (ms: number, y: boolean) => new Date(ms).getDate() + "." + (new Date(ms).getMonth() + 1) + (y ? "." + new Date(ms).getFullYear() : "");
  expect(changedWords(0, now)).toBe("Not changed yet");
  expect(changedWords(now - 10_000, now)).toBe("Changed just now");
  expect(changedWords(now - 60_000, now)).toBe("Changed 1 minute ago");
  expect(changedWords(at(20, 14, 10), now)).toBe("Changed 50 minutes ago");
  expect(changedWords(at(20, 9), now)).toBe("Changed 6 hours ago");
  expect(changedWords(at(19, 23), now)).toBe("Changed yesterday");
  expect(changedWords(at(3, 9), now, date)).toBe("Changed 3.12");
  expect(changedWords(new Date(2025, 4, 1).getTime(), now, date)).toBe("Changed 1.5.2025");
});

test("search joins titles and converted text: titles first, then text by score; one row a note; removed pages left out", () => {
  expect(wordsOf("Räkna DERIVATA, x²")).toEqual(["rakna", "derivata", "x²"].map((w) => w.normalize("NFD").replace(/[\u0300-\u036f]/g, "")));
  expect(titleMatches("Derivatives of sin", "deriv SIN")).toBe(true);
  expect(titleMatches("Derivatives", "integral")).toBe(false);
  expect(titleMatches("Derivatives", "  ")).toBe(false);
  const ns = [note("a", { title: "Limits", updated: 1 }), note("b", { title: "Limit laws", updated: 9 }), note("c", { title: "Algebra" }), note("d", { title: "Notes" })];
  const hit = (page: string, score: number, snippet: string): SearchHit => ({ page, score, snippet, by: "words" });
  const found = searchNotes(ns, "limit", [hit("c", 1, "the limit of x"), hit("a", 3, "a limit"), hit("zz", 9, "gone"), hit("d", 5, "limit again"), hit("d", 1, "worse")], "changed");
  expect(found.map((f) => [f.note.id, f.by, f.snippet])).toEqual([
    ["b", "title", null],
    ["a", "both", "a limit"],
    ["d", "text", "limit again"],
    ["c", "text", "the limit of x"],
  ]);
});

test("arrow keys move through the grid by one and by a row; Home and End; other keys do nothing", () => {
  // 7 tiles in rows of 3: 0 1 2 / 3 4 5 / 6
  const cases: [number, string, number | null][] = [
    [0, "ArrowLeft", 0],
    [0, "ArrowRight", 1],
    [2, "ArrowRight", 3],
    [6, "ArrowRight", 6],
    [4, "ArrowUp", 1],
    [1, "ArrowUp", 1],
    [1, "ArrowDown", 4],
    [4, "ArrowDown", 6],
    [5, "ArrowDown", 6],
    [6, "ArrowDown", 6],
    [3, "Home", 0],
    [3, "End", 6],
    [3, "a", null],
  ];
  for (const [from, key, want] of cases) expect({ from, key, to: gridMove(from, key, 3, 7) }).toEqual({ from, key, to: want });
  expect(gridMove(0, "ArrowDown", 1, 3)).toBe(1);
  expect(gridMove(0, "ArrowDown", 3, 0)).toBeNull();
});

test("choosing several: a toggle, and only the notes still shown stay chosen", () => {
  let s = toggled(new Set(), "a");
  s = toggled(s, "b");
  s = toggled(s, "a");
  expect([...s]).toEqual(["b"]);
  expect([...stillShown(new Set(["a", "b", "z"]), [note("a"), note("b")])]).toEqual(["a", "b"]);
});

test("the side list: Notes first, archived apart; a view names a live project or All notes", () => {
  const side = sideProjects(projects);
  expect(side.live.map((p) => p.id)).toEqual(["notes", "math"]);
  expect(side.archived.map((p) => p.id)).toEqual(["old"]);
  expect(sideProjects(null)).toEqual({ live: [], archived: [] });
  expect(placeOf("math", projects)).toBe("math");
  expect(placeOf("gone", projects)).toBe(ALL);
  expect(placeOf(null, projects)).toBe(ALL);
  expect(placeOf("notes", null)).toBe("notes");
  expect(placeName(ALL, projects)).toBe("All notes");
  expect(placeName("math", projects)).toBe("Math");
});

test("Continue: the note last opened here while it is live, else the most recently changed one, else none", () => {
  const n = (id: string, updated: number) => ({ id, title: id, created: 1, updated, strokes: 0 });
  const notes = [n("a", 5), n("b", 9), n("c", 7)];
  expect(continueOf(notes, "c")).toBe("c");
  // The last one opened was deleted (it is not live): the newest instead, never the deleted one.
  expect(continueOf(notes, "gone")).toBe("b");
  expect(continueOf(notes, null)).toBe("b");
  expect(continueOf([], "a")).toBeNull();
});

test("Recently deleted claims no days: the Mac keeps every deleted note and project until it is restored", () => {
  expect(binIntro(false)).toBe("Deleted notes and projects stay here until you restore them or delete them for good.");
  expect(binIntro(true)).toBe("Deleted notes and projects stay here until you restore them or delete them for good. A deleted project's notes stay in Notes.");
  for (const w of [binIntro(false), binIntro(true)]) expect(w).not.toMatch(/\d|days?\b/);
});

test("a long Recently deleted is shown a page at a time: the first rows, then Show more", () => {
  const items = Array.from({ length: 120 }, (_, i) => i);
  expect(binSlice(items, BIN_PAGE)).toEqual({ shown: items.slice(0, 50), more: 70 });
  expect(binSlice(items, 2 * BIN_PAGE).more).toBe(20);
  expect(binSlice(items, 3 * BIN_PAGE)).toEqual({ shown: items, more: 0 });
  expect(binSlice([], BIN_PAGE)).toEqual({ shown: [], more: 0 });
  expect(showMoreWords(70)).toBe("Show 50 more");
  expect(showMoreWords(20)).toBe("Show 20 more");
});

test("a blank note (no ink, no kept preview) is told apart from one whose preview is still to come", () => {
  expect(isBlankNote(note("a"))).toBe(true);
  expect(isBlankNote(note("a", { strokes: 3 }))).toBe(false);
  expect(isBlankNote(note("a", { thumb: { blob: SHA, width: 480, height: 360, paper: "auto", strokes: 0 } }))).toBe(false);
});

test("Delete for good asks once, in plain words, what goes, from where, and that it cannot be undone", () => {
  const now = new Date(2027, 1, 9, 12, 30).getTime();
  const alone = { devices: [], now };
  expect(purgeWords({ kind: "note", strokes: 12, removed: now }, alone)).toEqual([
    "This note and its 12 strokes leave Lära on your Mac now, and your other devices when they next sync. This cannot be undone.",
    "What you asked the tutor about it goes too. Explainers made from it stay.",
    "Ink written on another device and not synced yet goes too.",
    "Your Mac keeps a safety copy for 30 days.",
  ]);
  expect(purgeWords({ kind: "note", strokes: 1, removed: now }, alone)[0]).toContain("This note and its one stroke leave Lära");
  expect(purgeWords({ kind: "note", strokes: 0, removed: now }, alone)[0]).toStartWith("This note leaves Lära on your Mac now,");
  expect(purgeWords({ kind: "note", strokes: 12_400, removed: now }, alone)[0]).toContain("12,400 strokes");
  expect(purgeWords({ kind: "project" }, alone)).toEqual([
    "This project leaves Lära on your Mac now, and your other devices when they next sync. Its notes stay, in Notes. This cannot be undone.",
    "Your Mac keeps a safety copy for 30 days.",
  ]);
  // A device not heard from since the note was deleted is named, with since when; one heard from after it is not.
  const at = (month: number, day: number, h = 0, m = 0, year = 2027): number => new Date(year, month, day, h, m).getTime();
  const devices = parseDevices([
    { id: "a", label: "iPad", pairedAt: 1, revoked: false, lastSeen: at(1, 9, 9, 5) },
    { id: "b", label: "iPhone", pairedAt: 1, revoked: false, lastSeen: at(1, 9, 11) },
    { id: "c", label: "Old iPad", pairedAt: 1, revoked: true, lastSeen: 5 },
    { id: "d", label: "", revoked: false },
    7,
  ]);
  expect(devices.map((d) => d.label)).toEqual(["iPad", "iPhone"]);
  const removed = at(1, 9, 10);
  const ask = (list: typeof devices) => purgeWords({ kind: "note", strokes: 2, removed }, { devices: list, now });
  expect(ask(devices)[2]).toBe("Ink written on another device and not synced yet goes too. iPad has not synced since 09:05 today.");
  expect(ask(devices)[3]).toBe("Your Mac keeps a safety copy for 30 days. ro's own record on a paired device keeps it longer.");
  expect(ask([{ label: "iPad", seen: at(1, 8, 23) }])[2]).toEndWith("iPad has not synced since yesterday.");
  expect(ask([{ label: "iPad", seen: at(0, 3) }, { label: "iPhone", seen: null }])[2]).toEndWith("iPad has not synced since 3 January. iPhone has not synced yet.");
  expect(ask([{ label: "iPad", seen: at(11, 30, 0, 0, 2026) }])[2]).toEndWith("since 30 December 2026.");
  expect(ask(["A", "B", "C", "D", "E"].map((label) => ({ label, seen: null })))[2]).toEndWith("C has not synced yet. 2 more devices have not synced either.");
  // The Mac did not say: the question says so, and never that all is well.
  const unknown = purgeWords({ kind: "note", strokes: 2, removed }, { devices: null, now });
  expect(unknown[2]).toBe("Ink written on another device and not synced yet goes too. Lära could not check your other devices.");
  expect(unknown[3]).toBe("Your Mac keeps a safety copy for 30 days. ro's own record on a paired device keeps it longer.");
  expect(parseDevices({ error: "x" })).toEqual([]);
  expect(purgeFailWords(null, null)).toBe("Lära on your Mac did not answer, so this may not be deleted yet. Look again when it is back.");
  expect(purgeFailWords(404, "not-found")).toBe("That is not in Recently deleted any more.");
  expect(purgeFailWords(409, "page-live")).toBe("That is not deleted any more, so it was kept.");
  expect(purgeFailWords(409, "page-purged")).toBe("That was deleted for good already.");
  expect(purgeFailWords(500, "server")).toBe("Nothing was deleted for good. Try again.");
});
