import { expect, test } from "bun:test";
import { capPages, capWords, dayWords, keepsLess, keepsLessWords, keptLine, keptShare, keptWords, parseStorage, removesNothing, sizeWords, storageRows } from "./storage-data.ts";

const DAY = 86_400_000;
const answer = {
  v: 1,
  keptInk: { bytes: 12_400_000, pinnedBytes: 2_000_000, sections: 34, cap: 200, original: "30d", next: { at: Date.UTC(2027, 0, 3, 12), page: "alg", title: "Algebra" } },
  notes: { bytes: 48_000_000, pages: 12 },
  pictures: { bytes: 3_100_000 },
  previews: { bytes: 900_000 },
  explainers: { bytes: 2_000_000, count: 1 },
};

test("the Mac's answer read; anything else is none", () => {
  const f = parseStorage(answer)!;
  expect(f.keptInk).toEqual({ bytes: 12_400_000, pinnedBytes: 2_000_000, sections: 34, erasedBytes: 0, erasedStrokes: 0, cap: 200, original: "30d", next: { at: Date.UTC(2027, 0, 3, 12), page: "alg", title: "Algebra" } });
  expect(parseStorage({})).toBeNull();
  expect(parseStorage(null)).toBeNull();
  // A cap it does not know is the default; a missing size is 0.
  expect(parseStorage({ keptInk: { cap: 123 } })!.keptInk.cap).toBe(200);
  expect(parseStorage({ keptInk: {} })!.notes.bytes).toBe(0);
});

test("sizes and stops in plain words", () => {
  expect(sizeWords(0)).toBe("0 KB");
  expect(sizeWords(340_000)).toBe("340 KB");
  expect(sizeWords(1_400_000)).toBe("1.4 MB");
  expect(sizeWords(12_400_000)).toBe("12 MB");
  expect(sizeWords(1_200_000_000)).toBe("1.2 GB");
  expect(capWords(200)).toBe("200 MB");
  expect(capWords(1000)).toBe("1 GB");
  expect(capWords(10000)).toBe("10 GB");
  expect(capWords("none")).toBe("No limit");
  expect(capPages(200)).toBe("about 140 pages of writing");
  expect(capPages(50)).toBe("about 36 pages of writing");
  expect(capPages(10000)).toBe("about 7,100 pages of writing");
  expect(capPages("none")).toBe("all of it, as long as your Mac has room");
});

test("kept ink against the cap, and when the next goes", () => {
  const k = parseStorage(answer)!.keptInk;
  expect(keptWords(k)).toBe("12 MB of 200 MB");
  expect(keptShare(k)).toBe(6);
  expect(keptWords({ ...k, cap: "none" })).toBe("12 MB, no limit");
  expect(keptShare({ ...k, cap: "none" })).toBe(0);
  const now = Date.UTC(2026, 11, 20, 12);
  expect(keptLine(k, now)).toBe("The original ink of 34 converted sections, kept out of sight. 2 MB of it you keep with Keep this ink; that never goes. The next goes on 3 January, from Algebra.");
  expect(keptLine({ ...k, next: null, original: "forever", pinnedBytes: 0 }, now)).toBe("The original ink of 34 converted sections, kept out of sight. Nothing goes by time; past Keep at most, the oldest goes first.");
  expect(keptLine({ ...k, sections: 0 }, now)).toBe("No original ink is kept now: converted sections keep it only until it is due to go.");
  expect(dayWords(now + 2 * 60_000, now)).toBe("today");
  expect(dayWords(now + DAY, now)).toBe("tomorrow");
  expect(dayWords(now - DAY, now)).toBe("today");
});

test("each other thing kept says what it is", () => {
  const rows = storageRows(parseStorage(answer)!);
  expect(rows.map((r) => [r.title, r.size])).toEqual([["Notes", "48 MB"], ["Pictures", "3.1 MB"], ["Previews", "900 KB"], ["Explainers", "2 MB"]]);
  expect(rows[0]!.note).toBe("Everything written on 12 pages, with what it was turned into; the kept ink is part of it.");
  expect(rows[3]!.note).toBe("1 explainer the tutor made for you.");
});

test("a choice that keeps less is asked first, with what it removes; one that keeps more is not", () => {
  expect(keepsLess({ original: "30d", cap: 200 }, { original: "7d" })).toBe(true);
  expect(keepsLess({ original: "30d", cap: 200 }, { original: "1y" })).toBe(false);
  expect(keepsLess({ original: "forever", cap: 200 }, { original: "1y" })).toBe(true);
  expect(keepsLess({ original: "30d", cap: "none" }, { cap: 10000 })).toBe(true);
  expect(keepsLess({ original: "30d", cap: 200 }, { cap: 50 })).toBe(true);
  expect(keepsLess({ original: "30d", cap: 50 }, { cap: 200 })).toBe(false);
  // "Do not keep it" keeps the least of all: always asked first; any time choice after it keeps more.
  expect(keepsLess({ original: "1d", cap: 200 }, { original: "0d" })).toBe(true);
  expect(keepsLess({ original: "0d", cap: 200 }, { original: "1d" })).toBe(false);
  expect(keepsLessWords({ sections: 12, bytes: 30_000_000 })).toBe("This removes the kept original ink of 12 sections (30 MB) for good. It goes from every device a day from now; until then, changing this back keeps it.");
  expect(keepsLessWords({ sections: 1, bytes: 400_000 })).toStartWith("This removes the kept original ink of 1 section (400 KB) for good.");
  expect(keepsLessWords(null)).toStartWith("This may remove kept original ink for good, and Lära on your Mac cannot say how much just now.");
});

test("the copy of the notes kept after a compaction is its own row, with the day it may go", () => {
  const f = parseStorage({ ...answer, backup: { bytes: 40_000_000, until: Date.UTC(2027, 1, 9, 12) }, preview: { sections: 2, bytes: 5 } })!;
  expect(f.backup).toEqual({ bytes: 40_000_000, until: Date.UTC(2027, 1, 9, 12) });
  expect(f.preview).toEqual({ sections: 2, bytes: 5, erased: 0 });
  const row = storageRows(f).at(-1)!;
  expect(row).toEqual({ id: "backup", title: "Earlier notes", size: "40 MB", note: "Your notes as they were before removed ink was given back to the disk, kept until 9 February in case it was removed by mistake." });
  expect(parseStorage(answer)!.backup).toBeNull();
  expect(storageRows(parseStorage(answer)!).map((r) => r.id)).toEqual(["notes", "pictures", "previews", "explainers"]);
});

test("erased ink is counted in what is kept and said in the same line; a choice that removes it says so", () => {
  const f = parseStorage({ ...answer, keptInk: { ...answer.keptInk, erasedBytes: 1_000_000, erasedStrokes: 40 } })!;
  expect([f.keptInk.erasedBytes, f.keptInk.erasedStrokes]).toEqual([1_000_000, 40]);
  const now = Date.UTC(2027, 0, 1, 12);
  expect(keptLine(f.keptInk, now)).toBe("The original ink of 34 converted sections and 40 erased strokes, kept out of sight. 2 MB of it you keep with Keep this ink; that never goes. The next goes on 3 January, from Algebra.");
  expect(keptLine({ ...f.keptInk, sections: 0, pinnedBytes: 0, erasedStrokes: 1 }, now)).toBe("1 erased stroke, kept out of sight. The next goes on 3 January, from Algebra.");
  expect(keepsLessWords({ sections: 0, bytes: 2_000_000, erased: 3 })).toBe("This removes 3 erased strokes (2 MB) for good. It goes from every device a day from now; until then, changing this back keeps it.");
  expect(keepsLessWords({ sections: 2, bytes: 5_000_000, erased: 1 })).toContain("the kept original ink of 2 sections and 1 erased stroke (5 MB)");
  expect(removesNothing({ sections: 0, erased: 0 })).toBe(true);
  expect(removesNothing({ sections: 0, erased: 2 })).toBe(false);
});
