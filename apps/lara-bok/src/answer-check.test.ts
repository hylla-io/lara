import { describe, expect, test } from "bun:test";
import { answerInNotes, bookAnswer, normaliseMath } from "./answer-check.ts";

describe("an answer is kept only when the book gives it", () => {
  test("words: case, accents and spacing aside, but a word of its own", () => {
    expect(answerInNotes("A group of  two elements.", "...the answer is a Group of two elements, as shown")).toBe(true);
    expect(answerInNotes("Cafe", "the answer: café")).toBe(true);
    expect(answerInNotes("two", "twofold")).toBe(false);
  });

  test("mathematics: spacing and trivial LaTeX aside", () => {
    expect(normaliseMath("\\left( \\dfrac{1}{2} \\right)")).toBe(normaliseMath("(\\frac12)"));
    expect(answerInNotes("x = \\frac{1}{2}", "Answer to 1.4: $x=\\tfrac{1}{2}$.")).toBe(true);
    expect(answerInNotes("2\\cdot 3", "it is 2 \\cdot 3")).toBe(true);
    expect(answerInNotes("x = \\frac{1}{3}", "Answer to 1.4: $x=\\tfrac{1}{2}$.")).toBe(false);
  });

  test("a number is not found inside a longer number or a decimal", () => {
    expect(answerInNotes("6", "the limit is 6.")).toBe(true);
    expect(answerInNotes("6", "page 16, value 6.5, and 0.6")).toBe(false);
  });

  test("no place in the book, or not in the notes for that place: not kept", () => {
    expect(bookAnswer("6", "right after the exercise", "Answer: 6")).toBe("6");
    expect(bookAnswer("6", null, "Answer: 6")).toBeNull();
    expect(bookAnswer("6", " ", "Answer: 6")).toBeNull();
    expect(bookAnswer("7", "right after the exercise", "Answer: 6")).toBeNull();
    expect(bookAnswer(null, "page 3", "Answer: 6")).toBeNull();
  });
});
