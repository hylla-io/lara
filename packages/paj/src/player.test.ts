import { describe, expect, test } from "bun:test";
import type { Narrator, SpeakRequest } from "./narrator.ts";
import { createPlayer } from "./player.ts";
import type { Scene } from "./scene.ts";

/** Four sentences of five words: starts at 0, .25, .5, .75. Duration 20 / 2.55 + 1.2. */
const say = ["one two three four five", "six seven eight nine ten", "a b c d e", "f g h i j"] as const;
const D = 20 / 2.55 + 1.2;
const scene = (title: string): Scene => ({ title, narration: say, draw() {} });
const scenes = [scene("A"), scene("B"), scene("C")];

/** A narrator the test drives by hand. */
const fakeNarrator = () => {
  const calls: SpeakRequest[] = [];
  let cancels = 0;
  const narrator: Narrator = {
    gates: true,
    speak(r) {
      calls.push(r);
      return { cancel: () => (cancels += 1) };
    },
  };
  return { narrator, calls, cancels: () => cancels, last: () => calls[calls.length - 1] as SpeakRequest };
};

const run = (player: ReturnType<typeof createPlayer>, seconds: number, step = 0.05) => {
  for (let t = 0; t < seconds - 1e-9; t += step) player.tick(step);
};

describe("clock only", () => {
  test("starts on the final frame as a poster, plays from the start", () => {
    const p = createPlayer({ scenes });
    expect(p.view()).toMatchObject({ sceneIndex: 0, progress: 1, frame: 1, playing: false });
    p.play();
    expect(p.view()).toMatchObject({ progress: 0, playing: true, sentenceIndex: 0 });
    run(p, D * 0.5 + 0.01);
    expect(p.view().sentenceIndex).toBe(2);
  });

  test("a tick never moves more than the step limit", () => {
    const p = createPlayer({ scenes, startAtEnd: false });
    p.play();
    p.tick(30);
    expect(p.view().clock).toBeCloseTo(0.1, 12);
    p.tick(-5);
    p.tick(Number.NaN);
    expect(p.view().clock).toBeCloseTo(0.1, 12);
  });

  test("after the end and a short hold it moves to the next scene, and stops after the last", () => {
    const p = createPlayer({ scenes, holdSeconds: 0.5 });
    p.goTo(1);
    p.play();
    run(p, D + 0.3);
    expect(p.view()).toMatchObject({ sceneIndex: 1, progress: 1 });
    run(p, 0.3);
    expect(p.view()).toMatchObject({ sceneIndex: 2, playing: true });
    expect(p.view().progress).toBeLessThan(0.05);
    run(p, D + 1);
    expect(p.view()).toMatchObject({ sceneIndex: 2, progress: 1, playing: false });
  });

  test("seek, next, prev and goTo clamp", () => {
    const p = createPlayer({ scenes });
    p.seek(0.6);
    expect(p.view().progress).toBeCloseTo(0.6, 12);
    expect(p.view().sentenceIndex).toBe(2);
    p.prev();
    expect(p.view().sceneIndex).toBe(0);
    p.goTo(99);
    expect(p.view().sceneIndex).toBe(2);
    p.next();
    expect(p.view().sceneIndex).toBe(2);
  });

  test("a rate change keeps the position", () => {
    const p = createPlayer({ scenes });
    p.seek(0.4);
    p.setRate(2);
    expect(p.view().progress).toBeCloseTo(0.4, 12);
    expect(p.view().duration).toBeCloseTo(20 / 5.1 + 1.2, 12);
  });

  test("an empty scene list is refused", () => {
    expect(() => createPlayer({ scenes: [] })).toThrow();
  });
});

describe("narration sync", () => {
  test("rule 1: a sentence that starts jumps the clock forward to its start", () => {
    const f = fakeNarrator();
    const p = createPlayer({ scenes, narrator: f.narrator });
    p.play();
    f.last().onStart();
    f.last().onEnd();
    expect(f.last().text).toBe(say[1]);
    f.last().onStart();
    expect(p.view().progress).toBeCloseTo(0.25, 12);
    expect(p.view().sentenceIndex).toBe(1);
  });

  test("rule 2: while a sentence speaks the clock waits at the next start", () => {
    const f = fakeNarrator();
    const p = createPlayer({ scenes, narrator: f.narrator });
    p.play();
    f.last().onStart();
    run(p, D);
    expect(p.view().progress).toBeCloseTo(0.25, 12);
    expect(p.view().speaking).toBe(true);
    f.last().onEnd();
    run(p, 0.5);
    expect(p.view().progress).toBeGreaterThan(0.25);
  });

  test("the scene does not move on while the voice is still speaking", () => {
    const f = fakeNarrator();
    const p = createPlayer({ scenes, narrator: f.narrator, holdSeconds: 0.2 });
    p.play();
    for (let i = 0; i < 3; i += 1) {
      f.last().onStart();
      f.last().onEnd();
    }
    f.last().onStart();
    run(p, D + 2);
    expect(p.view()).toMatchObject({ sceneIndex: 0, progress: 1 });
    f.last().onEnd();
    run(p, 0.3);
    expect(p.view().sceneIndex).toBe(1);
    expect(f.last().text).toBe(say[0]);
  });

  test("with no voice start in time, the player runs on its clock", () => {
    const f = fakeNarrator();
    const p = createPlayer({ scenes, narrator: f.narrator, voiceTimeoutSeconds: 1 });
    p.play();
    run(p, 1.5);
    expect(f.cancels()).toBe(1);
    const late = f.last();
    late.onStart();
    expect(p.view().speaking).toBe(false);
    run(p, D - 1.5 + 0.1);
    expect(p.view()).toMatchObject({ sceneIndex: 0, progress: 1 });
  });

  test("rule 3: a late voice gives up one sentence, then is tried again on the next", () => {
    const f = fakeNarrator();
    const p = createPlayer({ scenes, narrator: f.narrator, voiceTimeoutSeconds: 1 });
    p.play();
    f.last().onStart();
    f.last().onEnd();
    const late = f.last();
    expect(late.text).toBe(say[1]);
    run(p, 1.2);
    expect(f.cancels()).toBe(1);
    // The late start of the given-up sentence is ignored.
    late.onStart();
    expect(p.view().speaking).toBe(false);
    // The clock reaches sentence 2 and the voice is asked again.
    run(p, D * 0.5 - 1.2 + 0.05);
    expect(f.last().text).toBe(say[2]);
    f.last().onStart();
    expect(p.view()).toMatchObject({ speaking: true, sentenceIndex: 2 });
    run(p, D);
    expect(p.view().progress).toBeCloseTo(0.75, 12);
    f.last().onEnd();
    expect(f.last().text).toBe(say[3]);
  });

  test("a voice that stops between sentences does not hold the picture for ever", () => {
    const f = fakeNarrator();
    const p = createPlayer({ scenes, narrator: f.narrator, voiceTimeoutSeconds: 1 });
    p.play();
    f.last().onStart();
    f.last().onEnd();
    run(p, D);
    expect(p.view().progress).toBe(1);
  });

  test("stale callbacks from an earlier scene are ignored", () => {
    const f = fakeNarrator();
    const p = createPlayer({ scenes, narrator: f.narrator });
    p.play();
    const old = f.last();
    p.next();
    old.onStart();
    old.onEnd();
    expect(p.view()).toMatchObject({ sceneIndex: 1, progress: 0, speaking: false });
    expect(f.calls.length).toBe(2);
  });

  test("pause cancels speech and play resumes from the sentence at the clock", () => {
    const f = fakeNarrator();
    const p = createPlayer({ scenes, narrator: f.narrator });
    p.play();
    p.pause();
    expect(f.cancels()).toBe(1);
    p.seek(0.55);
    p.play();
    expect(f.last().text).toBe(say[2]);
  });

  test("scrubbing can leave narration for the release", () => {
    const f = fakeNarrator();
    const p = createPlayer({ scenes, narrator: f.narrator });
    p.play();
    const before = f.calls.length;
    p.seek(0.3, { restartNarration: false });
    p.seek(0.6, { restartNarration: false });
    expect(f.calls.length).toBe(before);
    p.seek(0.8);
    expect(f.last().text).toBe(say[3]);
  });

  test("a narrator that calls back at once still walks every sentence in order", () => {
    const spoken: string[] = [];
    const eager: Narrator = {
      gates: true,
      speak(r) {
        spoken.push(r.text);
        r.onStart();
        r.onEnd();
        return { cancel() {} };
      },
    };
    const p = createPlayer({ scenes, narrator: eager });
    p.play();
    expect(spoken).toEqual([...say]);
    expect(p.view().speaking).toBe(false);
  });

  test("an error stops waiting for the voice", () => {
    const f = fakeNarrator();
    const p = createPlayer({ scenes, narrator: f.narrator });
    p.play();
    f.last().onStart();
    f.last().onError();
    run(p, D);
    expect(p.view().progress).toBe(1);
  });
});

describe("reduced motion", () => {
  test("frames do not animate: each scene shows its final frame", () => {
    const p = createPlayer({ scenes, reducedMotion: true, holdSeconds: 0.2 });
    p.play();
    expect(p.view()).toMatchObject({ progress: 0, frame: 1 });
    run(p, D * 0.5);
    expect(p.view().frame).toBe(1);
    expect(p.view().sentenceIndex).toBeGreaterThan(0);
  });

  test("it stops at the end of each scene and the person steps on", () => {
    const p = createPlayer({ scenes, reducedMotion: true, holdSeconds: 0.2 });
    p.play();
    run(p, D + 5);
    expect(p.view()).toMatchObject({ sceneIndex: 0, progress: 1, frame: 1, playing: false });
    p.next();
    expect(p.view()).toMatchObject({ sceneIndex: 1, frame: 1, playing: false });
    p.play();
    run(p, D + 5);
    expect(p.view()).toMatchObject({ sceneIndex: 1, progress: 1, playing: false });
  });

  test("it waits for the voice before stopping at the scene end", () => {
    const f = fakeNarrator();
    const p = createPlayer({ scenes, narrator: f.narrator, reducedMotion: true });
    p.play();
    for (let i = 0; i < 3; i += 1) {
      f.last().onStart();
      f.last().onEnd();
    }
    f.last().onStart();
    run(p, D + 2);
    expect(p.view()).toMatchObject({ sceneIndex: 0, playing: true, speaking: true });
    f.last().onEnd();
    run(p, 0.1);
    expect(p.view()).toMatchObject({ sceneIndex: 0, progress: 1, playing: false });
  });

  test("a frame the user seeks to is shown, and changing scene pins the final frame again", () => {
    const p = createPlayer({ scenes, reducedMotion: true });
    p.seek(0.4);
    expect(p.view().frame).toBeCloseTo(0.4, 12);
    p.next();
    expect(p.view().frame).toBe(1);
  });

  test("it can be switched on and off while running", () => {
    const p = createPlayer({ scenes, startAtEnd: false });
    p.play();
    run(p, 1);
    p.setReducedMotion(true);
    expect(p.view().frame).toBe(1);
    p.setReducedMotion(false);
    expect(p.view().frame).toBeLessThan(1);
  });
});

test("subscribers hear changes until they leave", () => {
  const p = createPlayer({ scenes });
  const seen: number[] = [];
  const off = p.subscribe((v) => seen.push(v.sceneIndex));
  p.next();
  off();
  p.next();
  expect(seen).toEqual([1]);
});
