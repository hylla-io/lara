import { expect, test } from "bun:test";
import { buildCatalog } from "./catalog.ts";
import { renderPage } from "./page.ts";
import { FakeEl, fakeRow } from "./testing/fake-dom.ts";
import { applyVoiceFilter, FILTERS, filterCounts, filterKeys, MAX_RECOMMENDED, pinVoice, showCounts } from "./voice-filter.ts";

test("each voice answers to the chips of its language, On this Mac for the Mac's own, and Recommended when ranked", () => {
  const cases: [string, string, boolean, string][] = [
    ["openrouter", "en_US", false, "en-us"],
    ["openai", "en", true, "en-us rec"],
    ["openrouter", "en_GB", false, "en-gb"],
    ["mac", "en_GB", false, "en-gb mac"],
    ["mac", "en_AU", false, "other mac"],
    ["mac", "sv_SE", false, "other mac"],
    ["openrouter", "mixed", true, "other rec"],
  ];
  for (const [provider, language, rec, want] of cases) expect([provider, language, filterKeys(provider, language, rec)]).toEqual([provider, language, want]);
  expect(filterCounts(["en-us rec", "en-gb mac", "other mac"])).toEqual({ rec: 1, all: 3, "en-us": 1, "en-gb": 1, other: 1, mac: 2 });
  // Recommended first, because the page opens on it; All last, never the default.
  expect(FILTERS.map((f) => f.key)).toEqual(["rec", "en-us", "en-gb", "other", "mac", "all"]);
});

const list = () =>
  new FakeEl("UL").append(fakeRow("a", "en-us rec", 0), fakeRow("b", "other mac", 2), fakeRow("c", "en-gb mac", 3));

test("a chip shows the list's rows it names and hides the rest, and touches nothing else", () => {
  const l = list();
  const shown = () => l.children.filter((r) => !r.hidden).map((r) => r.getAttribute("data-voice"));
  applyVoiceFilter(l as unknown as ParentNode, "mac");
  expect(shown()).toEqual(["b", "c"]);
  applyVoiceFilter(l as unknown as ParentNode, "rec");
  expect(shown()).toEqual(["a"]);
  applyVoiceFilter(l as unknown as ParentNode, "all");
  expect(shown()).toEqual(["a", "b", "c"]);
  expect(l.all().flatMap((e) => e.moves)).toEqual([]);
});

test("pinning a voice moves its row above the list and returns the one there to its place; counts follow", () => {
  const l = list();
  const pin = new FakeEl("UL").append(fakeRow("yours", "en-gb rec", 1));
  const chips = new FakeEl("DIV").append(...["rec", "mac", "all"].map((k) => new FakeEl("SPAN", { "data-count": k })));
  const asEl = (e: FakeEl) => e as unknown as Element;
  const ids = (e: FakeEl) => e.children.map((r) => r.getAttribute("data-voice"));
  l.children[2]!.hidden = true;
  const got = pinVoice(asEl(pin), asEl(l), "c");
  expect(got).toBe(pin.children[0] as unknown as Element);
  expect([ids(pin), ids(l)]).toEqual([["c"], ["a", "yours", "b"]]);
  // the pinned row is never left hidden
  expect(pin.children[0]!.hidden).toBe(false);
  showCounts(chips as unknown as ParentNode, l as unknown as ParentNode);
  expect(chips.children.map((s) => s.textContent)).toEqual(["2", "1", "3"]);
  expect(pinVoice(asEl(pin), asEl(l), "nobody")).toBe(null);
  expect([ids(pin), ids(l)]).toEqual([[], ["a", "yours", "b", "c"]]);
});

const groups = buildCatalog(
  [
    { name: "Samantha", locale: "en_US", sample: "" },
    { name: "Karen", locale: "en_AU", sample: "" },
    { name: "Alva", locale: "sv_SE", sample: "" },
  ],
  () => true,
);
const choice = { voice: "openrouter:hexgrad/kokoro-82m:af_heart", speed: 1, chosenAt: "2026-12-18T00:00:00Z" };
const rowsOf = (html: string, id: string) => {
  const ul = new RegExp('<ul class="[^"]*" id="' + id + '">([\\s\\S]*?)</ul>').exec(html)?.[1] ?? "";
  return [...ul.matchAll(/<li class="h-row v-row" data-voice="([^"]+)" data-order="\d+" data-filter="([^"]*)"( hidden)?>/g)].map((m) => ({ voice: m[1], filter: m[2] ?? "", hidden: m[3] !== undefined }));
};

test("the chooser opens on his voice and the recommended ones only; each voice is in the page once; counts are what they show", () => {
  const html = renderPage(groups, choice);
  const pinned = rowsOf(html, "pin");
  const listed = rowsOf(html, "list");
  expect(pinned.map((r) => r.voice)).toEqual(["openrouter:hexgrad/kokoro-82m:af_heart"]);
  const open = listed.filter((r) => !r.hidden);
  expect(open.every((r) => r.filter.split(" ").includes("rec"))).toBe(true);
  expect(open.length).toBeGreaterThan(0);
  expect(open.length).toBeLessThanOrEqual(MAX_RECOMMENDED);
  const every = [...pinned, ...listed].map((r) => r.voice);
  expect(new Set(every).size).toBe(every.length);
  expect(every.length).toBe(groups.flatMap((g) => g.voices).length);
  for (const f of FILTERS) {
    const n = listed.filter((r) => f.key === "all" || r.filter.split(" ").includes(f.key)).length;
    expect([f.key, html.includes(`<span class="h-chip-n" data-count="${f.key}">${n}</span>`)]).toEqual([f.key, true]);
  }
  expect(html).toContain('data-filter-key="rec" aria-pressed="true"');
  expect(html).toContain('data-filter-key="all" aria-pressed="false"');
  // No table anywhere: one compact row per voice.
  expect(html).not.toContain("<table");
});

test("with the Mac's own voices off, the page has no Mac row and offers no empty \"This Mac\" chip", () => {
  const html = renderPage(buildCatalog([], () => true).filter((g) => g.provider !== "mac"), null);
  expect(html).not.toContain('data-voice="mac:');
  expect(html).toContain('data-filter-key="mac" hidden');
  expect(html).not.toContain('data-filter-key="rec" hidden');
});

test("with no voice chosen nothing is pinned, and the page says so in one line", () => {
  const html = renderPage(groups, null);
  expect(rowsOf(html, "pin")).toEqual([]);
  expect(html).toContain('<p id="current" class="h-hint choice" aria-live="polite">No voice chosen yet.</p>');
});
