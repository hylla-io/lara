import { expect, test } from "bun:test";
import { capPages, capWords, dayWords, keptLine, keptShare, keptWords, parseStorage, sizeWords, storageRows } from "./storage-data.ts";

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
  expect(f.keptInk).toEqual({ bytes: 12_400_000, pinnedBytes: 2_000_000, sections: 34, cap: 200, original: "30d", next: { at: Date.UTC(2027, 0, 3, 12), page: "alg", title: "Algebra" } });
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
