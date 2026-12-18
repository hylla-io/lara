import { expect, test } from "bun:test";
import * as paj from "./index.ts";

test("the public entry exposes the engine, the player and the demo", () => {
  const names = [
    "clamp", "seg", "easeInOutCubic", "lerp", "mid", "mapper", "createPen", "shapesToSvg", "createSvgDomRenderer",
    "render", "renderStill", "narrationTimeline", "sceneDuration", "createPlayer", "silentNarrator",
    "createSpeechNarrator", "mountPlayer", "keyAction", "playerStyles", "manim", "paper", "unitCircleScene",
    "frame", "lerpCamera", "theme", "themes", "stageTheme", "paperTheme", "chalkTheme", "createAudioNarrator", "createAutoNarrator", "SILENT_WAV_BYTES", "NO_NARRATION_NOTE",
    "withVoiceTiming", "voiceMarks", "cubicBezier", "steps", "graph", "drawFraction", "axes", "plot", "markAlong", "renderFrames", "storyboard",
  ];
  for (const n of names) expect([n, n in paj]).toEqual([n, true]);
});

test("the three themes are data, and the old palette names still point at them", () => {
  expect(paj.themes.stage.hues).toEqual({ blue: "#8fb0ff", teal: "#55cbbd", amber: "#f2a463", violet: "#b79dff", rose: "#ff8597", green: "#73d394" });
  expect(paj.paper).toMatchObject({ background: "#faf9f6", ink: "#1b1a18", accent: "#2b55c9" });
  expect<paj.Theme>(paj.manim).toBe(paj.stageTheme);
  for (const t of Object.values(paj.themes)) expect(JSON.parse(JSON.stringify(t))).toEqual(t);
});
