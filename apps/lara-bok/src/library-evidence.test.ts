import { describe, expect, test } from "bun:test";
import { fakeModel } from "uttag";
import { contentWords, decisionId, definitionAgreement, joinCandidates, libraryWordWeights } from "./library-candidates.ts";
import { DEFAULT_MIN_AGREEMENT_FOR_SAME, joinLibrary } from "./library-join.ts";
import { caseBooks } from "./library-cases.test-support.ts";
import { mergeLibrary } from "./library-merge.ts";
import { addBook, emptyLibrary, type Library } from "./library.ts";
import { yesJudge } from "./library.test-support.ts";
import { memoryStore } from "./state.ts";

function caseLibrary(): Library {
  const [a, b] = caseBooks();
  return addBook(addBook(emptyLibrary(), a), b);
}

describe("the evidence a \"same\" verdict needs", () => {
  test("common words and words frequent across the library count for little or nothing", () => {
    expect([...contentWords("Every open cover of the spaces has finite subcovers")].sort()).toEqual(["cover", "open", "subcover"]);
    expect(definitionAgreement("A set in a space with a map.", "A map of a set to a space.", new Map())).toBe(0);
    // "group" is in every definition of this library, so it weighs nothing; "coset" decides.
    const lib = caseLibrary();
    const weights = new Map([["group", 0], ["coset", 2], ["kernel", 2]]);
    expect(definitionAgreement("group coset", "group kernel", weights)).toBe(0);
    expect(definitionAgreement("group coset", "group coset", weights)).toBe(1);
    const w = libraryWordWeights(lib);
    expect(w.get("subcover")!).toBeGreaterThan(w.get("open")!);
  });

  const cases: { word: string; a: string; b: string; joined: boolean }[] = [
    { word: "normal: a subgroup in group theory, a space in topology", a: "alg/normal", b: "ana/normal", joined: false },
    { word: "kernel: of a homomorphism, of an integral operator", a: "alg/kernel", b: "ana/kernel", joined: false },
    { word: "field: in algebra, in physics", a: "alg/field", b: "ana/field", joined: false },
    { word: "regular: an element of a ring, a space in topology", a: "alg/regular", b: "ana/regular", joined: false },
    { word: "compact: the same idea in both books", a: "alg/compact", b: "ana/compact-set", joined: true },
  ];

  test("a careless judge that calls every pair the same merges only the pair the evidence supports", async () => {
    const { library } = await joinLibrary({ library: caseLibrary(), dir: "lib", store: memoryStore(), model: fakeModel(Array.from({ length: 10 }, () => yesJudge)) });
    const merged = mergeLibrary(library);
    const candidates = joinCandidates(caseLibrary());
    for (const c of cases) {
      const id = decisionId({ book: "alg", concept: c.a }, { book: "ana", concept: c.b });
      const d = library.decisions.find((x) => x.id === id);
      expect(d?.verdict, c.word).toBe("same");
      const p = candidates.find((x) => x.a.concept === c.a && x.b.concept === c.b)!;
      expect(p.agreement >= DEFAULT_MIN_AGREEMENT_FOR_SAME, c.word).toBe(c.joined);
      expect(d?.scores.agreement, c.word).toBe(Math.round(p.agreement * 1000) / 1000);
      if (c.joined) {
        expect(d?.held, c.word).toBeUndefined();
        expect(merged.applied, c.word).toContainEqual({ decision: id, effect: "joined" });
      } else {
        expect(d?.held, c.word).toContain("the definitions agree too little once common words are left out");
        expect(d?.held, c.word).toContain("a person must accept this join");
        expect(merged.applied.some((x) => x.decision === id), c.word).toBe(false);
      }
    }
    expect(merged.applied.filter((x) => x.effect === "joined")).toHaveLength(1);
  });

  test("names that differ hold a \"same\" verdict, however well the definitions agree", async () => {
    const lib = caseLibrary();
    const [a, b] = caseBooks();
    // The same compact definition under another name in a third book.
    const third = { ...b, sources: [{ ...b.sources[0]!, id: "thr", title: "A Third Book" }], concepts: [{ ...b.concepts[4]!, id: "thr/heine-borel-property", title: "Heine-Borel property", spans: [{ source: "thr" }] }] };
    const withThird = addBook(lib, third);
    expect(a.concepts[4]!.title).toBe("Compact");
    const { library } = await joinLibrary({ library: withThird, dir: "lib", store: memoryStore(), model: fakeModel(Array.from({ length: 10 }, () => yesJudge)) });
    const d = library.decisions.find((x) => x.id === decisionId({ book: "ana", concept: "ana/compact-set" }, { book: "thr", concept: "thr/heine-borel-property" }))!;
    expect(d.verdict).toBe("same");
    expect(d.held).toContain("the names differ");
  });
});
