import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type AudioElementLike, DEFAULT_THEMES, SILENT_WAV_BYTES, type SpeechSynthesisLike, themes } from "@hylla-io/paj";
import { siteLayout } from "./index.ts";
import { pageNarrator, parseThemeChoice, themeOptions, UNLOCK_SRC } from "./paj-choice.ts";

class FakeAudio implements AudioElementLike {
  src = "";
  currentTime = 0;
  playbackRate = 1;
  played = 0;
  play(): Promise<void> {
    this.played += 1;
    return Promise.resolve();
  }
  pause(): void {}
  addEventListener(): void {}
  removeEventListener(): void {}
}

const quiet = { onStart() {}, onEnd() {}, onError() {} };

test("the narrator is paj's chain: prepared audio first, else silent captions; the browser's speech is never used", () => {
  // This test process has neither Audio nor speechSynthesis, so each case gives only what it fakes.
  const audio = new FakeAudio();
  const spoken: string[] = [];
  const synth: SpeechSynthesisLike = { speak: (u) => void spoken.push((u as unknown as { text: string }).text), cancel() {}, getVoices: () => [] };
  const makeUtterance = (text: string) => ({ text }) as unknown as SpeechSynthesisUtterance;

  const both = pageNarrator({ makeAudio: () => audio, synth, makeUtterance });
  expect(both.gates).toBe(true);
  both.track!({ src: "/a.m4a", from: 0, rate: 1, ...quiet });
  expect(audio.played).toBe(1);
  // A scene without prepared audio is captions only: the browser's voice is not a narrator here.
  both.speak({ text: "A scene without audio.", rate: 1, ...quiet });
  expect(spoken).toEqual([]);

  // Speech alone is no narrator: the page is as silent as one with no sound at all.
  const speechOnly = pageNarrator({ synth, makeUtterance });
  expect(speechOnly.gates).toBe(false);
  speechOnly.speak({ text: "Still silent.", rate: 1, ...quiet });
  expect(spoken).toEqual([]);

  const none = pageNarrator({});
  expect(none.gates).toBe(false);
});

test("sound unlocks with the page's own silent file, never a data: URL the server's policy refuses", async () => {
  const audio = new FakeAudio();
  pageNarrator({ makeAudio: () => audio }).unlock?.();
  expect([audio.src, audio.played]).toEqual([UNLOCK_SRC, 1]);
  expect(UNLOCK_SRC.startsWith("/")).toBe(true);
  // The file is in the site folder the server serves, and holds paj's silent clip.
  const bytes = new Uint8Array(await readFile(join(siteLayout.staticRoot, UNLOCK_SRC.slice(1))));
  expect([...bytes]).toEqual([...SILENT_WAV_BYTES]);
});

test("the theme follows the colour scheme by default; a chosen theme is fixed with its own scheme", () => {
  expect(parseThemeChoice(null)).toBe("system");
  expect(parseThemeChoice("chalk")).toBe("chalk");
  expect(parseThemeChoice("neon")).toBe("system");
  expect(themeOptions("system")).toEqual({ theme: DEFAULT_THEMES, colorScheme: "system" });
  expect(themeOptions("paper")).toEqual({ theme: themes.paper, colorScheme: "light" });
  expect(themeOptions("stage")).toEqual({ theme: themes.stage, colorScheme: "dark" });
  expect(themeOptions("chalk").colorScheme).toBe(themes.chalk.scheme);
});
