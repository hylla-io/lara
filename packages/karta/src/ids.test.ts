import { describe, expect, test } from "bun:test";
import { allocateIds, baseId, type IdRequest, normaliseTitle, shortHash } from "./ids.ts";

describe("stable ids", () => {
  const titles: [string, string][] = [
    ["Linear Map", "linear-map"],
    ["  Cauchy–Schwarz inequality ", "cauchy-schwarz-inequality"],
    ["Théorème de Bézout", "theoreme-de-bezout"],
    ["The ε-δ definition", "the-ε-δ-definition"],
    ["Rank–nullity (2.3)", "rank-nullity-2-3"],
    ["???", "untitled"],
  ];
  for (const [title, slug] of titles) test(`normalises "${title}"`, () => expect(normaliseTitle(title)).toBe(slug));

  const ok = (r: ReturnType<typeof allocateIds>): string[] => {
    if (!r.ok) throw new Error(r.faults.map((f) => f.message).join("; "));
    return r.value;
  };
  const idsByKey = (items: IdRequest[]): Map<string, string> => {
    const ids = ok(allocateIds(items));
    return new Map(items.map((it, i) => [`${it.title}|${it.disambiguator ?? ""}`, ids[i]!]));
  };

  test("the review's case: an id does not depend on extraction order", () => {
    const lemmaA = { sourceId: "s", title: "Lemma", disambiguator: "p1" };
    const lemmaB = { sourceId: "s", title: "Lemma", disambiguator: "p9" };
    const lemma2 = { sourceId: "s", title: "Lemma 2", disambiguator: "p5" };
    const one = idsByKey([lemmaA, lemmaB, lemma2]);
    const two = idsByKey([lemma2, lemmaB, lemmaA]);
    expect(two).toEqual(one);
    expect(one.get("Lemma 2|p5")).toBe("s/lemma-2");
    expect(one.get("Lemma|p1")).toBe(`s/lemma--${shortHash("p1")}`);
    expect(one.get("Lemma|p9")).toBe(`s/lemma--${shortHash("p9")}`);
  });

  test("every order of a run gives each item the same id", () => {
    const items: IdRequest[] = [
      { sourceId: "axler", title: "Span", disambiguator: "c1" },
      { sourceId: "axler", title: "Basis", disambiguator: "c2" },
      { sourceId: "axler", title: "span", disambiguator: "c3" },
      { sourceId: "axler", title: "Span 2" },
      { sourceId: "other", title: "Span" },
    ];
    const want = idsByKey(items);
    const perms = (xs: IdRequest[]): IdRequest[][] =>
      xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
    for (const p of perms(items)) expect(idsByKey(p)).toEqual(want);
    expect(want.get("Basis|c2")).toBe("axler/basis");
    expect(want.get("Span 2|")).toBe("axler/span-2");
    expect(want.get("Span|")).toBe("other/span");
  });

  test("a hash is stable text, not a counter", () => {
    expect(shortHash("c3-s2-p41")).toBe(shortHash("c3-s2-p41"));
    expect(shortHash("")).toBe("811c9dc5");
    expect(shortHash("a")).toBe("e40c292c");
    expect(baseId({ sourceId: "b", title: "X" })).toBe("b/x");
  });

  test("refuses a collision it cannot separate", () => {
    const codes = (items: IdRequest[]) => {
      const r = allocateIds(items);
      return r.ok ? [] : r.faults.map((f) => f.code);
    };
    expect(codes([{ sourceId: "b", title: "X" }, { sourceId: "b", title: "x", disambiguator: "p2" }])).toEqual(["collision-without-disambiguator"]);
    expect(codes([{ sourceId: "b", title: "X", disambiguator: "p2" }, { sourceId: "b", title: "x", disambiguator: "p2" }])).toEqual(["same-disambiguator"]);
  });

  test("the refuter's case: a fault is said once per title group, not once per item", () => {
    const r = allocateIds([{ sourceId: "b", title: "X" }, { sourceId: "b", title: "x" }, { sourceId: "b", title: "X." }, { sourceId: "b", title: "x", disambiguator: "p" }]);
    expect(r.ok ? [] : r.faults.map((f) => f.message)).toEqual(["b/x: 4 items share this title, and 3 have no disambiguator"]);
    const same = { sourceId: "b", title: "Y", disambiguator: "p2" };
    const s = allocateIds([same, same, same]);
    expect(s.ok ? [] : s.faults.map((f) => f.code)).toEqual(["same-disambiguator"]);
  });
});
