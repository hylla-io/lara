import { describe, expect, test } from "bun:test";
import { pageTerms } from "./terms.ts";
import { CALCULUS_PAGE, CODE_PAGE, SWEDISH_PAGE } from "./test-pages.ts";

const texts = (page: string, options = {}): string[] => pageTerms(page, options).terms.map((t) => t.text);

describe("pageTerms on sample pages", () => {
  test("a calculus page: names, maths words and spoken LaTeX, no common words", () => {
    const got = texts(CALCULUS_PAGE);
    for (const want of ["Cauchy–Schwarz", "Riemann", "Lebesgue", "Augustin-Louis Cauchy", "Hermann Schwarz", "epsilon", "integral", "limit", "infinity", "derivative"]) expect(got).toContain(want);
    for (const never of ["the", "For", "Take", "Compare", "Exercise", "show", "function", "sin", "cos", "x_n"]) expect(got).not.toContain(never);
  });

  test("the words of a longer name are not hinted again alone", () => {
    const got = texts(CALCULUS_PAGE);
    expect(got).not.toContain("Hermann");
    expect(got).not.toContain("Augustin-Louis");
  });

  test("names rank above common maths words; repeated terms rank higher", () => {
    const got = pageTerms(CALCULUS_PAGE).terms;
    const at = (t: string): number => got.findIndex((x) => x.text === t);
    expect(at("Riemann")).toBeLessThan(at("continuous"));
    expect(at("epsilon")).toBe(0);
    expect(got.find((t) => t.text === "epsilon")?.count).toBe(3);
  });

  test("inflected maths words count as one term", () => {
    const got = texts(CALCULUS_PAGE);
    expect(got.filter((t) => t.startsWith("integral")).length).toBe(1);
    const sv = pageTerms(SWEDISH_PAGE).terms;
    const eigen = sv.filter((t) => t.text.toLowerCase().startsWith("egenvärde"));
    expect(eigen.length).toBe(1);
    expect(eigen[0]?.count).toBe(3);
  });

  test("a Swedish page keeps its diacritics and drops Swedish common words", () => {
    const got = texts(SWEDISH_PAGE);
    for (const want of ["lambda", "Gram–Schmidt", "Sparr", "diagonaliserbar", "egenvektorer"]) expect(got).toContain(want);
    expect(got.some((t) => t.includes("ä"))).toBe(true);
    for (const never of ["Låt", "och", "att", "säger", "kapitel"]) expect(got).not.toContain(never);
  });

  test("a code page: identifiers, acronyms and names", () => {
    const got = texts(CODE_PAGE);
    for (const want of ["FSRS", "FSRS-5", "next_interval", "scheduleReview", "computeStability", "TypeScript", "Anki", "Jarrett Ye"]) expect(got).toContain(want);
    expect(got).not.toContain("Notes");
    expect(got).not.toContain("19");
  });
});

describe("pageTerms budget", () => {
  test("the prompt stays inside the character budget, best terms first", () => {
    for (const budget of [20, 60, 120, 480]) {
      const r = pageTerms(CALCULUS_PAGE, { budgetChars: budget });
      expect(r.terms.map((t) => t.text).join(", ").length).toBeLessThanOrEqual(budget);
      expect(r.prompt.length).toBeLessThanOrEqual(budget + 1);
    }
    expect(pageTerms(CALCULUS_PAGE, { budgetChars: 20 }).terms[0]?.text).toBe("epsilon");
  });

  test("maxTerms and maxTermChars cut the key terms", () => {
    expect(pageTerms(CALCULUS_PAGE, { maxTerms: 3 }).keyterms.length).toBe(3);
    expect(pageTerms(CALCULUS_PAGE, { maxTermChars: 10 }).keyterms.every((t) => t.length <= 10)).toBe(true);
  });

  test("an empty or plain page gives no terms and an empty prompt", () => {
    expect(pageTerms("")).toEqual({ terms: [], prompt: "", keyterms: [] });
    expect(pageTerms("This is a page. It has some words in it.").prompt).toBe("");
  });

  test("the default budget suits a 224-token prompt", () => {
    const long = Array.from({ length: 200 }, (_, i) => "Name" + String.fromCharCode(97 + (i % 26)) + String.fromCharCode(97 + Math.floor(i / 26)) + " met Person" + i).join(". ");
    const r = pageTerms(long);
    expect(r.prompt.length).toBeLessThanOrEqual(481);
    expect(r.terms.length).toBeGreaterThan(10);
  });
});

describe("pageTerms on LaTeX", () => {
  test("commands are mapped to spoken names; words in \\text and \\operatorname are kept", () => {
    const got = texts(String.raw`We have $\nabla \cdot F = \partial_x F$ and $\operatorname{Hom}(V, W)$ with $\xi \in \text{Kernel space}$ and $\otimes$.`);
    for (const want of ["nabla", "partial", "xi", "Hom", "tensor product"]) expect(got).toContain(want);
    expect(got).not.toContain("cdot");
    expect(got).not.toContain("in");
  });

  test("display environments are taken out of the prose", () => {
    const got = texts(String.raw`Text before. \begin{align} Foo &= Bar \end{align} After it.`);
    expect(got).not.toContain("Foo");
    expect(got).not.toContain("Bar");
  });
});
