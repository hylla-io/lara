import { expect, test } from "bun:test";
import { PEN_TIPS } from "./pen-profile.ts";
import { sampleStroke, tipShapes } from "./tip-icons.ts";

test("every tip has an icon of its own", () => {
  const drawn = PEN_TIPS.map((t) => JSON.stringify(tipShapes(t)));
  expect(new Set(drawn).size).toBe(PEN_TIPS.length);
  for (const t of PEN_TIPS) expect(tipShapes(t).length).toBeGreaterThan(1);
});

test("each tip's sample is the same line, written with that tip and the chosen width", () => {
  const pen = sampleStroke("pen", 3);
  const pencil = sampleStroke("pencil", 3);
  expect(pen.samples).toEqual(pencil.samples);
  expect(pen.meta.tool).toBe("pen");
  expect(pencil.meta.tool).toBe("pencil");
  expect(sampleStroke("fineliner", 4.5).meta).toMatchObject({ tool: "marker", baseWidth: 4.5 });
});
