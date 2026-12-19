import { describe, expect, test } from "bun:test";
import type { Narrator, SpeakRequest, TrackRequest } from "./narrator.ts";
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

describe("prepared audio", () => {
  /** Four sentences in an 11.2 second scene: the last voice ends at 10, then the usual pause. */
  const marks = [
    { sentence: 0, start: 0.5, end: 2.5 },
    { sentence: 1, start: 3, end: 5 },
    { sentence: 2, start: 5.5, end: 8 },
    { sentence: 3, start: 8.5, end: 10 },
  ];
  const voiced = (title: string): Scene => ({ title, narration: { sentences: say, audio: { src: title + ".mp3", marks } }, draw() {} });
  const AD = 10 + 1.2;

  const fakeVoices = () => {
    const tracks: Array<{ req: TrackRequest; time: number | null; cancelled: boolean }> = [];
    const speaks: SpeakRequest[] = [];
    const narrator: Narrator = {
      gates: true,
      speak(r) {
        speaks.push(r);
        return { cancel() {} };
      },
      track(req) {
        const t = { req, time: null as number | null, cancelled: false };
        tracks.push(t);
        return { cancel: () => void (t.cancelled = true), time: () => t.time };
      },
    };
    const last = () => tracks[tracks.length - 1] as { req: TrackRequest; time: number | null; cancelled: boolean };
    return { narrator, tracks, speaks, last };
  };

  test("audio sets the scene's length and windows", () => {
    const p = createPlayer({ scenes: [voiced("A")] });
    expect(p.view().duration).toBeCloseTo(AD, 12);
  });

  test("the clock waits for sound to start, then follows the file; rules 1 and 2 hold", () => {
    const v = fakeVoices();
    const p = createPlayer({ scenes: [voiced("A"), voiced("B")], narrator: v.narrator });
    p.play();
    // Asked at once, from where the picture is.
    expect(v.tracks.length).toBe(1);
    expect(v.last().req).toMatchObject({ src: "A.mp3", from: 0, rate: 1 });
    run(p, 1);
    expect(p.view().clock).toBe(0);
    expect(p.view().voice).toBe("audio");
    v.last().req.onStart();
    v.last().time = 1;
    p.tick(0.016);
    expect(p.view()).toMatchObject({ clock: 1, sentenceIndex: 0, speaking: true });
    // Rule 1: the voice reaches sentence 1, and the clock is at its start at once.
    v.last().time = 3;
    p.tick(0.016);
    expect(p.view().clock).toBeCloseTo(3, 9);
    expect(p.view().sentenceIndex).toBe(1);
    // Rule 2: the voice stalls inside sentence 1, and the clock may not pass sentence 2's start.
    v.last().time = 4.9;
    run(p, 5);
    expect(p.view().clock).toBeCloseTo(4.9, 9);
    expect(p.view().clock).toBeLessThan(5.5);
    // The file ends; the clock runs on, holds, and the next scene's file is asked for.
    v.last().time = 10.2;
    p.tick(0.016);
    v.last().req.onEnd();
    run(p, 2.5);
    expect(p.view().sceneIndex).toBe(1);
    expect(v.last().req.src).toBe("B.mp3");
  });

  test("pause stops the file; play resumes it where the picture is, at the rate", () => {
    const v = fakeVoices();
    const p = createPlayer({ scenes: [voiced("A")], narrator: v.narrator });
    p.play();
    v.last().req.onStart();
    v.last().time = 4;
    p.tick(0.016);
    p.pause();
    expect(v.last().cancelled).toBe(true);
    p.setRate(2);
    p.play();
    expect(v.last().req).toMatchObject({ from: 4, rate: 2 });
    v.last().req.onStart();
    v.last().time = 6;
    p.tick(0.016);
    expect(p.view().clock).toBeCloseTo(3, 9);
  });

  test("a file that fails falls back to speech from the sentence the picture is in", () => {
    const v = fakeVoices();
    const p = createPlayer({ scenes: [voiced("A")], narrator: v.narrator });
    p.seek(0.5);
    p.play();
    v.last().req.onError();
    expect(v.speaks.map((s) => s.text)).toEqual([say[2]]);
    expect(p.view().voice).toBe("speech");
    // The broken file is not asked for again in this scene.
    p.pause();
    p.play();
    expect(v.tracks.length).toBe(1);
  });

  test("a file that never starts is given up after the voice timeout", () => {
    const v = fakeVoices();
    const p = createPlayer({ scenes: [voiced("A")], narrator: v.narrator, voiceTimeoutSeconds: 1 });
    p.play();
    run(p, 1.2);
    expect(v.last().cancelled).toBe(true);
    expect(v.speaks.length).toBe(1);
  });

  test("muted: no voice is asked for and captions follow the clock; unmuting starts the file where the picture is", () => {
    const v = fakeVoices();
    const p = createPlayer({ scenes: [voiced("A")], narrator: v.narrator, muted: true });
    p.play();
    run(p, 3.2);
    expect([v.tracks.length, v.speaks.length]).toEqual([0, 0]);
    expect(p.view()).toMatchObject({ voice: "none", muted: true, sentenceIndex: 1 });
    p.setMuted(false);
    expect(v.last().req.from).toBeCloseTo(3.2, 6);
    p.setMuted(true);
    expect(v.last().cancelled).toBe(true);
  });
});

describe("the voice error state", () => {
  test("a speech error shows until a voice starts again", () => {
    const f = fakeNarrator();
    const p = createPlayer({ scenes, narrator: f.narrator });
    p.play();
    f.last().onError();
    expect(p.view().voiceError).toBe(true);
    p.seek(0.3);
    f.last().onStart();
    expect(p.view().voiceError).toBe(false);
  });
});

test("a scene stepped to while paused shows its finished picture; playing, it starts from its beginning", () => {
  const two: Scene[] = [{ title: "A", narration: ["One two three."], draw() {} }, { title: "B", narration: ["Four five six."], draw() {} }];
  const p = createPlayer({ scenes: two });
  p.goTo(1);
  expect(p.view()).toMatchObject({ sceneIndex: 1, progress: 1, playing: false });
  p.play();
  expect(p.view().progress).toBe(0);
  p.goTo(0);
  expect(p.view()).toMatchObject({ sceneIndex: 0, progress: 0, playing: true });
});

test("a scene that is one part of a longer file starts at its offset and stops at its own end", () => {
  const tracks: Array<{ req: TrackRequest; time: number | null; cancelled: boolean }> = [];
  const narrator: Narrator = {
    gates: true,
    speak: () => ({ cancel() {} }),
    track(req) {
      const t = { req, time: null as number | null, cancelled: false };
      tracks.push(t);
      return { cancel: () => void (t.cancelled = true), time: () => t.time };
    },
  };
  const part = (title: string, offset: number): Scene => ({
    title,
    narration: { sentences: ["One.", "Two."], audio: { src: "all.mp3", offset, duration: 4, marks: [{ sentence: 0, start: 0.2, end: 1.5 }, { sentence: 1, start: 1.9, end: 3.6 }] } },
    draw() {},
  });
  const p = createPlayer({ scenes: [part("A", 0), part("B", 4)], narrator });
  p.goTo(1);
  p.play();
  const t = tracks[tracks.length - 1]!;
  expect(t.req).toMatchObject({ src: "all.mp3", from: 4 });
  t.req.onStart();
  t.time = 6;
  p.tick(0.016);
  // Two seconds into the part: the clock counts from the part's start, not the file's.
  expect(p.view().clock).toBeCloseTo(2, 9);
  expect(p.view().sentenceIndex).toBe(1);
  // Past the part's end the file is stopped: the next part's voice is never heard in this scene.
  t.time = 8.05;
  p.tick(0.016);
  expect(t.cancelled).toBe(true);
  expect(p.view().voice).toBe("none");
});

describe("the poster's caption", () => {
  test("by default a scene opened paused captions its last sentence; with posterSentence first, its first", () => {
    expect(createPlayer({ scenes }).view().sentenceIndex).toBe(3);
    const p = createPlayer({ scenes, posterSentence: "first" });
    expect(p.view()).toMatchObject({ progress: 1, sentenceIndex: 0 });
    p.goTo(2);
    expect(p.view()).toMatchObject({ sceneIndex: 2, progress: 1, sentenceIndex: 0 });
    // Moved to the end on purpose, the end's own sentence shows.
    p.seek(1);
    expect(p.view().sentenceIndex).toBe(3);
    // Played to its end and paused, too.
    p.goTo(1);
    p.play();
    p.pause();
    p.seek(1);
    expect(p.view().sentenceIndex).toBe(3);
  });
});
