import { expect, test } from "bun:test";
import * as paj from "./index.ts";

test("the public entry exposes the engine, the player and the demo", () => {
  const names = [
    "clamp", "seg", "easeInOutCubic", "lerp", "mid", "mapper", "createPen", "shapesToSvg", "createSvgDomRenderer",
    "render", "renderStill", "narrationTimeline", "sceneDuration", "createPlayer", "silentNarrator",
    "createSpeechNarrator", "mountPlayer", "keyAction", "playerStyles", "manim", "paper", "unitCircleScene",
    "frame", "lerpCamera", "graph", "drawFraction", "axes", "plot", "markAlong", "renderFrames", "storyboard",
  ];
  for (const n of names) expect([n, n in paj]).toEqual([n, true]);
});

test("palettes are data with the seed's colours and the paper page", () => {
  expect(paj.manim).toMatchObject({ blue: "#58c4dd", teal: "#5cd0b3", green: "#83c167", yellow: "#f4e04d", gold: "#f0ac5f", red: "#fc6255", purple: "#9a72ac" });
  expect(paj.paper).toMatchObject({ background: "#faf9f6", ink: "#1b1a18", accent: "#2b55c9" });
  for (const pal of [paj.manim, paj.paper]) expect(JSON.parse(JSON.stringify(pal))).toEqual(pal);
});
