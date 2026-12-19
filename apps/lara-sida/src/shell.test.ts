import { expect, test } from "bun:test";
import { explainerRows, rowText } from "./shell.ts";
import { conceptRows, conceptsWords, cornerAfterKey, cornerWords, FALLBACK_WORDS, hitRows, hitsWords, HITS_SHOWN, menuLabel, nearestCorner, parseCorner, parseTheme, PLACES, placeOf, shownPlaces, sideAttr, SYNC_WORDS, trailOf } from "./shell.ts";

test("the six places, in their order, each with its own address", () => {
  expect(PLACES.map((p) => p.label)).toEqual(["Notebook", "Course", "Tutor", "My hand", "Explainers", "Settings"]);
  expect(new Set(PLACES.map((p) => p.href)).size).toBe(6);
  for (const p of PLACES) expect(p.href.startsWith("/")).toBe(true);
});

test("a place with no page yet is left out of the menu, never linked to nothing", () => {
  expect(shownPlaces().every((p) => p.built)).toBe(true);
  expect(shownPlaces().length).toBe(PLACES.filter((p) => p.built).length);
  expect(placeOf("tutor").href).toBe("/tutor.html");
  expect(placeOf("settings").href).toBe("/settings.html");
});

test("the trail: the place alone by default; the last step never links", () => {
  expect(trailOf("course", undefined)).toEqual([{ label: "Course" }]);
  expect(trailOf("course", [])).toEqual([{ label: "Course" }]);
  expect(trailOf("course", [{ label: "Course", href: "/map.html" }, { label: "Sets", href: "/x" }])).toEqual([{ label: "Course", href: "/map.html" }, { label: "Sets" }]);
});

test("the button's name says the sync state in words when a page drives one", () => {
  expect(menuLabel(null, false)).toBe("Menu: places and search");
  expect(menuLabel(SYNC_WORDS.saving, true)).toBe("Menu: tools and places. Saving");
});

test("the nearest corner of a point", () => {
  const box = { left: 0, top: 0, width: 1000, height: 800 };
  const cases: [number, number, string][] = [[10, 10, "top-left"], [990, 10, "top-right"], [10, 790, "bottom-left"], [990, 790, "bottom-right"], [500, 400, "top-right"]];
  for (const [x, y, want] of cases) expect({ x, y, c: nearestCorner(x, y, box) }).toEqual({ x, y, c: want as never });
});

test("arrow keys move the button to the neighbouring corner", () => {
  expect(cornerAfterKey("top-right", "ArrowLeft")).toBe("top-left");
  expect(cornerAfterKey("top-left", "ArrowDown")).toBe("bottom-left");
  expect(cornerAfterKey("bottom-left", "ArrowRight")).toBe("bottom-right");
  expect(cornerAfterKey("bottom-right", "ArrowUp")).toBe("top-right");
  expect(cornerAfterKey("top-right", "ArrowRight")).toBe("top-right");
  expect(cornerAfterKey("top-right", "a")).toBe("top-right");
});

test("a stored corner is read safely, and maps to lara.css's data-side", () => {
  expect(parseCorner(null)).toBe("top-right");
  expect(parseCorner("nonsense")).toBe("top-right");
  expect(parseCorner("bottom-left")).toBe("bottom-left");
  expect(sideAttr("top-right")).toBeNull();
  expect(sideAttr("top-left")).toBe("left");
  expect(sideAttr("bottom-right")).toBe("bottom-right");
  expect(cornerWords("bottom-left")).toBe("bottom left");
});

test("a stored theme is read safely", () => {
  expect(parseTheme("dark")).toBe("dark");
  expect(parseTheme("light")).toBe("light");
  expect(parseTheme(null)).toBe("system");
  expect(parseTheme("blue")).toBe("system");
});

test("search hits become rows that open the notebook at the page and region", () => {
  const answer = { hits: [{ page: "p1", region: "r 1", snippet: "odd squared", score: 1, by: "words" }, { page: "p9", snippet: "even", score: 0.5, by: "words" }], meaning: "off" };
  const pages = { pages: [{ id: "p1", title: "Proofs", created: 0, updated: 0, strokes: 3 }] };
  expect(hitRows(answer, pages)).toEqual([
    { title: "odd squared", where: "Proofs", href: "/?page=p1&region=r%201", page: "p1", region: "r 1" },
    { title: "even", where: "A page of your notebook", href: "/?page=p9", page: "p9" },
  ]);
  const byMeaning = { hits: [{ page: "p1", snippet: "odd", score: 0.8, by: "meaning" }, { page: "p1", snippet: "odd", score: 0.9, by: "both" }], meaning: "on" };
  expect(hitRows(byMeaning, pages).map((r) => r.where)).toEqual(["Proofs · by meaning", "Proofs"]);
  expect(hitRows({ nonsense: true }, null)).toEqual([]);
  const many = { hits: Array.from({ length: 20 }, (_, i) => ({ page: "p" + (i + 1), snippet: "s", score: 1, by: "words" })), meaning: "off" };
  expect(hitRows(many, null).length).toBe(HITS_SHOWN);
});

test("the count of hits in words", () => {
  expect(hitsWords(0)).toBe("Nothing found in your notebook.");
  expect(hitsWords(1)).toBe("1 place found.");
  expect(hitsWords(3)).toBe("3 places found.");
});

test("a region's picture becomes a thumbnail address; a picture not searched and a picture alone are named", () => {
  const key = "a".repeat(64);
  const answer = { hits: [{ page: "p1", region: "r1", snippet: "", score: 1, by: "meaning", picture: key, pictureLeftOut: true }, { page: "p1", region: "r2", snippet: "x", score: 1, by: "words", picture: "not-a-key" }], meaning: "on" };
  const rows = hitRows(answer, null);
  expect(rows[0]).toEqual({ title: "A marked picture", where: "A page of your notebook · by meaning · picture not searched", href: "/?page=p1&region=r1", page: "p1", region: "r1", thumb: "/api/blob/" + key });
  expect(rows[1]?.thumb).toBeUndefined();
});

test("concepts become rows that open the course at the concept; the gist says what it is", () => {
  const answer = { hits: [], concepts: [{ id: "c/limit", title: "Limit", gist: "What a function approaches.", score: 1, by: "meaning" }, { title: "no id" }], meaning: "on" };
  expect(conceptRows(answer)).toEqual([{ title: "Limit", where: "What a function approaches.", href: "/course.html#/concept/c%2Flimit" }]);
  expect(conceptsWords(1)).toBe("1 concept found.");
  expect(conceptsWords(2)).toBe("2 concepts found.");
});

test("each fallback is one plain line that says the matches are by words, with no word for developers", () => {
  for (const line of Object.values(FALLBACK_WORDS)) {
    expect(line).toMatch(/^Search by meaning .+, so these are word matches\.$/);
    expect(line).not.toMatch(/OPENROUTER|server|HTTP|key|\b[45]0\d\b/i);
  }
});

test("a search row's words: a LaTeX line break is a space, and bare LaTeX is drawn whole; words keep their $…$", () => {
  const cases: Array<[string, { latex: string | null; text: string }]> = [
    ["x^2 - 4 = 0 \\\\ x = 2", { latex: "x^2 - 4 = 0 \\qquad x = 2", text: "x^2 - 4 = 0 x = 2" }],
    ["\\frac{a}{b} \\newline c", { latex: "\\frac{a}{b} \\qquad c", text: "\\frac{a}{b} c" }],
    ["The slope $2 \\cdot 3$ is six", { latex: null, text: "The slope $2 \\cdot 3$ is six" }],
    ["odd squared is odd", { latex: null, text: "odd squared is odd" }],
    ["Since the derivative of x^2 is never negative here", { latex: null, text: "Since the derivative of x^2 is never negative here" }],
  ];
  for (const [given, want] of cases) expect([given, rowText(given)]).toEqual([given, want]);
});

test("kept explainers the search found are rows by title that open each explainer", () => {
  expect(explainerRows({ explainers: [{ id: "x1", title: "Limits", snippet: "s", score: 1 }] })).toEqual([{ title: "Limits", href: "/paj.html#x/x1" }]);
  expect(explainerRows({})).toEqual([]);
});
