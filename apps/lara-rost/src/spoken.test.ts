import { describe, expect, test } from "bun:test";
import { sentencesOf, spokenOf } from "@hylla-io/paj";
import { demoScenes, demoScenesFor } from "@hylla-io/paj/demo";
import { spokenText } from "./spoken.ts";

/** Every built-in scene, in both frames: the captions a voice can be asked to say. */
const SCENES = [...demoScenes, ...demoScenesFor("compact")];

describe("spokenText", () => {
  test("mathematics between dollar signs is said as a teacher says it; plain words are kept", () => {
    expect(spokenText("Here is the graph of $y = \\frac{x^2}{2}$.")).toBe("Here is the graph of y equals x squared over two.");
    expect(spokenText("  Plain words, no math. ")).toBe("Plain words, no math.");
  });

  test("the spoken words of a caption give themselves back", () => {
    const once = spokenText("The slope is $\\frac{dy}{dx}$ at $x = 1$.");
    expect(spokenText(once)).toBe(once);
  });

  test("no dollar sign, backslash or LaTeX reaches a voice from any built-in scene's caption", () => {
    const captions = SCENES.flatMap((s) => sentencesOf(s.narration).map((c) => ({ title: s.title, c })));
    expect(captions.length).toBeGreaterThan(10);
    // The kit's explainers hold mathematics, so this guard reads real formulas, not only prose.
    expect(captions.some(({ c }) => c.includes("$"))).toBe(true);
    for (const { title, c } of captions) {
      const said = spokenText(c);
      const where = title + ": " + c + " -> " + said;
      expect(said, where).not.toMatch(/[$\\{}^_]/);
      expect(said, where).not.toMatch(/end fraction|numerator/i);
      expect(said, where).not.toBe("");
    }
  });

  test("the words a page sends (the scene's spoken words) are the words decided here", () => {
    for (const s of SCENES) {
      const captions = sentencesOf(s.narration);
      expect(spokenOf(s.narration).map(spokenText), s.title).toEqual(captions.map(spokenText));
    }
  });
});
