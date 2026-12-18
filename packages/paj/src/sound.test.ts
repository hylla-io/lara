/**
 * Sound outside a tap. iPadOS plays nothing that no tap started: a sentence or scene that starts from the frame loop
 * may be refused. These tests drive the real narrator and player with an audio element that acts like iPadOS.
 */
import { expect, test } from "bun:test";
import { mountPlayer, type FrameScheduler } from "./mount.ts";
import { createAudioNarrator, createAutoNarrator, createSpeechNarrator, isAutoplayRefusal, SILENT_WAV, SILENT_WAV_BYTES, type SpeechSynthesisLike, type TrackRequest } from "./narrator.ts";
import { createPlayer } from "./player.ts";
import type { Scene } from "./scene.ts";
import { createTaps, settle, TapAudio, type AutoplayPolicy } from "./testing/fake-audio.ts";
import { FakeDocument, FakeMediaQuery, type FakeElement } from "./testing/fake-dom.ts";

const voiced = (title: string, src: string): Scene => ({
  title,
  narration: {
    sentences: ["First sentence here.", "Second sentence here."],
    audio: { src, marks: [{ sentence: 0, start: 0, end: 1 }, { sentence: 1, start: 1, end: 2 }], duration: 2 },
  },
  draw: (pen, p) => pen.dot([0, 0], { opacity: p }),
});
const scenes = [voiced("One", "one.mp3"), voiced("Two", "two.mp3")];

test("unlock plays a silent moment inside the tap and pauses it, once", async () => {
  const taps = createTaps();
  const audio = new TapAudio(taps);
  const n = createAudioNarrator({ makeAudio: () => audio });
  taps.tap(() => n.unlock());
  expect(audio.plays).toEqual([{ src: SILENT_WAV, inTap: true, allowed: true }]);
  await settle();
  expect(audio.paused).toBe(true);
  taps.tap(() => n.unlock());
  expect(audio.plays.length).toBe(1);
  // The element a tap started may now play a scene's file from the frame loop.
  const events: string[] = [];
  n.track({ src: "one.mp3", from: 0, rate: 1, onStart: () => events.push("start"), onEnd() {}, onError: (r) => events.push("error " + r) });
  await settle();
  expect(audio.plays.at(-1)).toEqual({ src: "one.mp3", inTap: false, allowed: true });
  expect(events).toEqual([]);
  expect(SILENT_WAV.startsWith("data:audio/wav;base64,UklGR")).toBe(true);
});

test("unlock leaves a file asked for in the same tap alone; a refused unlock is tried on the next tap", async () => {
  const taps = createTaps();
  const audio = new TapAudio(taps);
  const n = createAudioNarrator({ makeAudio: () => audio });
  taps.tap(() => {
    n.track({ src: "one.mp3", from: 0, rate: 1, onStart() {}, onEnd() {}, onError() {} });
    n.unlock();
  });
  expect(audio.plays.map((p) => p.src)).toEqual(["one.mp3"]);
  expect(audio.src).toBe("one.mp3");

  const shy = new TapAudio(taps, "strict");
  const m = createAudioNarrator({ makeAudio: () => shy, unlockSrc: "silence.wav" });
  m.unlock();
  await settle();
  m.unlock();
  expect(shy.plays.map((p) => [p.src, p.allowed])).toEqual([
    ["silence.wav", false],
    ["silence.wav", false],
  ]);
});

test("a page's own silent file: the auto narrator's unlock plays it in the tap, so no data: URL is needed", async () => {
  const taps = createTaps();
  const audio = new TapAudio(taps);
  const n = createAutoNarrator({ makeAudio: () => audio, unlockSrc: "/silence.wav" });
  taps.tap(() => n.unlock?.());
  expect(audio.plays).toEqual([{ src: "/silence.wav", inTap: true, allowed: true }]);
  expect(audio.plays.some((p) => p.src.startsWith("data:"))).toBe(false);
  await settle();
  expect(audio.paused).toBe(true);
  // The bytes such a file holds are the ones the data URL carries.
  const head = String.fromCharCode(...SILENT_WAV_BYTES.slice(0, 4)) + String.fromCharCode(...SILENT_WAV_BYTES.slice(8, 12));
  expect([head, SILENT_WAV_BYTES.length]).toEqual(["RIFFWAVE", 844]);
  expect(atob(SILENT_WAV.slice(SILENT_WAV.indexOf(",") + 1))).toBe(String.fromCharCode(...SILENT_WAV_BYTES));
});

test("a refusal by the autoplay rule is reported as blocked; anything else as failed", async () => {
  const taps = createTaps();
  const audio = new TapAudio(taps, "strict");
  const n = createAudioNarrator({ makeAudio: () => audio });
  const reasons: (string | undefined)[] = [];
  const req = (src: string): TrackRequest => ({ src, from: 0, rate: 1, onStart() {}, onEnd() {}, onError: (r) => reasons.push(r) });
  n.track(req("one.mp3"));
  await settle();
  n.track(req("two.mp3"));
  audio.fire("error");
  expect(reasons).toEqual(["blocked", "failed"]);
  expect(isAutoplayRefusal({ name: "NotAllowedError" })).toBe(true);
  expect(isAutoplayRefusal(new Error("NotAllowedError"))).toBe(false);
});

test("speech: not-allowed is blocked, and unlock speaks one silent utterance unless a sentence is already speaking", () => {
  const spoken: { text: string; volume?: number; onerror?: ((e: { error: string }) => void) | null }[] = [];
  const synth: SpeechSynthesisLike = { speak: (u) => void spoken.push(u as never), cancel() {}, getVoices: () => [] };
  const make = (text: string) => ({ text, volume: 1, onerror: null }) as unknown as SpeechSynthesisUtterance;
  const n = createSpeechNarrator({ synth, makeUtterance: make });
  n.unlock?.();
  n.unlock?.();
  expect(spoken.map((u) => [u.text, u.volume])).toEqual([["", 0]]);
  const reasons: (string | undefined)[] = [];
  n.speak({ text: "Hi.", rate: 1, onStart() {}, onEnd() {}, onError: (r) => reasons.push(r) });
  spoken[1]?.onerror?.({ error: "not-allowed" });
  expect(reasons).toEqual(["blocked"]);
  const busy = createSpeechNarrator({ synth, makeUtterance: make });
  busy.speak({ text: "Now.", rate: 1, onStart() {}, onEnd() {}, onError() {} });
  busy.unlock?.();
  expect(spoken.map((u) => u.text)).toEqual(["", "Hi.", "Now."]);
});

test("the player: blocked sound runs the clock with captions in step and asks for no other voice; retrySound plays again", async () => {
  const taps = createTaps();
  const audio = new TapAudio(taps, "strict");
  const spoken: string[] = [];
  const speech = { gates: true, speak: (r: { text: string }) => (spoken.push(r.text), { cancel() {} }) };
  const narrator = createAudioNarrator({ makeAudio: () => audio, speech });
  const p = createPlayer({ scenes, narrator, startAtEnd: false });
  p.play();
  await settle();
  expect(p.view()).toMatchObject({ soundBlocked: true, voice: "none", voiceError: false, sentenceIndex: 0 });
  for (let i = 0; i < 30; i += 1) p.tick(0.05);
  expect(p.view().clock).toBeCloseTo(1.5, 9);
  expect(p.view().sentenceIndex).toBe(1);
  expect(spoken).toEqual([]);
  taps.tap(() => p.retrySound());
  expect(audio.plays.at(-1)).toEqual({ src: "one.mp3", inTap: true, allowed: true });
  expect(audio.currentTime).toBe(1.5);
  expect(p.view()).toMatchObject({ soundBlocked: false, voice: "audio" });
});

const manual = () => {
  const queue = new Map<number, (t: number) => void>();
  let id = 0;
  const scheduler: FrameScheduler = {
    request: (cb) => (queue.set((id += 1), cb), id),
    cancel: (i) => void queue.delete(i),
  };
  const frame = (t: number): void => {
    const cbs = [...queue.values()];
    queue.clear();
    for (const cb of cbs) cb(t);
  };
  return { scheduler, frame };
};

const mountOn = (policy: AutoplayPolicy, list: readonly Scene[] = scenes) => {
  const taps = createTaps();
  const audio = new TapAudio(taps, policy);
  const doc = new FakeDocument();
  const host = doc.createElement("div");
  const s = manual();
  const m = mountPlayer(host as unknown as HTMLElement, {
    scenes: list,
    narrator: createAudioNarrator({ makeAudio: () => audio }),
    scheduler: s.scheduler,
    matchMedia: () => new FakeMediaQuery(false) as unknown as MediaQueryList,
  });
  const root = host.children[0] as FakeElement;
  const byClass = (c: string) => root.find((e) => e.getAttribute("class") === c) as FakeElement;
  const play = root.find((e) => e.getAttribute("aria-label") === "Play") as FakeElement;
  let t = 0;
  const frames = (seconds: number): void => {
    for (let i = 0; i < Math.round(seconds * 60); i += 1) s.frame((t += 1000 / 60));
  };
  return { taps, audio, m, byClass, play, frames };
};

test("mounted: the Play tap starts scene one; scene two starts from the frame loop on the same element, with no tap", async () => {
  const { taps, audio, m, play, frames, byClass } = mountOn("ios");
  taps.tap(() => play.dispatch("click"));
  expect(audio.plays).toEqual([{ src: "one.mp3", inTap: true, allowed: true }]);
  audio.fire("playing");
  frames(0.1);
  audio.currentTime = 2;
  frames(0.1);
  audio.fire("ended");
  // The scene is 3.2 s (the last mark and a pause), then a 0.9 s hold.
  frames(2.5);
  await settle();
  expect(m.player.view().sceneIndex).toBe(1);
  expect(audio.plays.at(-1)).toEqual({ src: "two.mp3", inTap: false, allowed: true });
  expect(m.player.view().soundBlocked).toBe(false);
  expect(byClass("paj-sound").getAttribute("data-state")).toBe("on");
});

test("mounted: when the browser still refuses, the Sound button asks for a tap, captions keep in step, and the tap plays", async () => {
  const { taps, audio, m, play, frames, byClass } = mountOn("strict");
  // A first press that the browser does not count as a tap (a script, or a refusal anyway).
  play.dispatch("click");
  await settle();
  const sound = byClass("paj-sound");
  expect([sound.getAttribute("aria-label"), sound.getAttribute("aria-pressed"), sound.getAttribute("data-state")]).toEqual(["Sound", "false", "off"]);
  expect(byClass("paj-status").textContent).toContain("Tap to turn sound on");
  expect(byClass("paj-status").getAttribute("data-sound")).toBe("off");
  // Captions are announced while no voice reads them, and they follow the clock.
  expect(byClass("paj-sr").getAttribute("aria-live")).toBe("polite");
  frames(1.2);
  const on = byClass("paj-captions").find((e) => e.getAttribute("aria-current") === "true");
  expect(on?.textContent).toBe("Second sentence here. ");
  taps.tap(() => sound.dispatch("click"));
  expect(audio.plays.at(-1)).toMatchObject({ src: "one.mp3", inTap: true, allowed: true });
  expect(m.player.view()).toMatchObject({ soundBlocked: false, muted: false, voice: "audio" });
  expect([sound.getAttribute("aria-pressed"), sound.getAttribute("data-state")]).toEqual(["true", "on"]);
});

test("mounted: a first scene with no file still unlocks the element in the Play tap, so a later scene's file may play", async () => {
  const quiet: Scene = { title: "Quiet", duration: { kind: "seconds", seconds: 1 }, draw() {} };
  const { taps, audio, m, play, frames } = mountOn("ios", [quiet, voiced("Two", "two.mp3")]);
  taps.tap(() => play.dispatch("click"));
  expect(audio.plays).toEqual([{ src: SILENT_WAV, inTap: true, allowed: true }]);
  frames(2.2);
  await settle();
  expect(m.player.view().sceneIndex).toBe(1);
  expect(audio.plays.at(-1)).toEqual({ src: "two.mp3", inTap: false, allowed: true });
  expect(m.player.view().soundBlocked).toBe(false);
});
