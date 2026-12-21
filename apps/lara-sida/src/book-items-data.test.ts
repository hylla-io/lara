import { describe, expect, test } from "bun:test";
import { holdsFigure, MORE_FROM_BOOKS, NEEDS_FIGURE } from "./course-data.ts";

describe("a book's problem and its figure", () => {
  test("a statement holds a figure note of its own when a placeholder is in its text", () => {
    expect(holdsFigure([{ kind: "text", text: "Use the graph. [image: a line through the origin]" }])).toBe(true);
    expect(holdsFigure([{ kind: "text", text: "Read the value from the graph in Figure 2." }])).toBe(false);
    expect(holdsFigure([{ kind: "math", latex: "x" }])).toBe(false);
  });
  test("the words a page says are plain and short", () => {
    expect(NEEDS_FIGURE).toBe("Needs the book's figure");
    expect(MORE_FROM_BOOKS).toBe("More from your books");
  });
});
