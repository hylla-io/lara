import { describe, expect, test } from "bun:test";
import { hasMathematics, statementBody, THIN_STATEMENT_CHARS, thinStatement } from "./statement.ts";

describe("thinStatement: a statement that names an exercise without posing it", () => {
  // Each row: the statement as stage B wrote it, and whether it is thin. Taken from the course's books.
  const cases: [string, boolean][] = [
    ["Exercise Try It #2: Evaluate the limit of a polynomial algebraically.", true],
    ["Exercise Example 1.3: Find zeros and y-intercepts of a function.", true],
    ["Exercise 1: (1A) Verify that addition in 𝐂 is commutative.", false],
    ["Exercise 2.1: Show an identity for tan.", true],
    ["Exercise 1.38: Find an antiderivative. (Integrand missing from the notes.)", true],
    ["Exercise 12: Solve the system for the unknowns given in the book (prompt not in notes)", true],
    ["Exercise 3: Exercise on singular values of an operator on $\\mathbf C^2$; see the book.", true],
    ["Exercise Example 11: From a table, find f(3) and solve f(x) = 6.", false],
    ["Exercise 7: (1A) Check that (−1+√3 i)/2 cubes to 1.", false],
    ["Exercise 1.2.1: Given t>0, find a natural number n with 1/n²<t.", false],
    ["Exercise 2: Evaluate $\\lim_{x \\to 2} (x^2 + 3x - 1)$.", false],
    ["Exercise 4: Prove that 3 divides 4^n - 1 for every natural number n.", false],
    ["Exercise 5: Explain why equivalence relations matter, and show how they give a partition.", false],
  ];
  for (const [statement, thin] of cases) test((thin ? "thin: " : "posed: ") + statement, () => expect(thinStatement(statement)).toBe(thin));

  test("the label is not counted: a body just under the limit is thin, one at it is not", () => {
    const body = (n: number): string => "Explain the idea of a proof in words".padEnd(n, " words").slice(0, n);
    expect(thinStatement("Exercise 9.9.9: " + body(THIN_STATEMENT_CHARS - 1))).toBe(true);
    expect(thinStatement("Exercise 9.9.9: " + body(THIN_STATEMENT_CHARS))).toBe(false);
  });

  test("statementBody drops only stage B's label", () => {
    expect(statementBody("Exercise Try It #2: Evaluate the limit.")).toBe("Evaluate the limit.");
    expect(statementBody("Evaluate f: x maps to x.")).toBe("Evaluate f: x maps to x.");
  });

  test("hasMathematics: words alone, or a hyphen between words, are not mathematics", () => {
    expect(hasMathematics("Solve a first-order equation and/or a system")).toBe(false);
    expect(hasMathematics("Solve y' = 2y")).toBe(true);
    expect(hasMathematics("Find g(2)")).toBe(true);
    expect(hasMathematics("Compute 3x + 1 at a point")).toBe(true);
    expect(hasMathematics("Show \\(a\\) divides b")).toBe(true);
  });
});
