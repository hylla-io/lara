import { expect, test } from "bun:test";
import {
  createAudioNarrator,
  createAutoNarrator,
  createSpeechNarrator,
  silentNarrator,
  type AudioElementLike,
  type SpeakRequest,
  type SpeechSynthesisLike,
  type TrackRequest,
} from "./narrator.ts";

class FakeUtterance {
  voice: unknown = null;
  lang = "";
  rate = 1;
  onstart: (() => void) | null = null;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly text: string) {}
}

const setup = () => {
  const spoken: FakeUtterance[] = [];
  let cancels = 0;
  const synth: SpeechSynthesisLike = {
    speak: (u) => void spoken.push(u as unknown as FakeUtterance),
    cancel: () => void (cancels += 1),
    getVoices: () => [],
  };
  const voice = { name: "Test", lang: "en-GB" } as unknown as SpeechSynthesisVoice;
  const narrator = createSpeechNarrator({
    synth,
    makeUtterance: (t) => new FakeUtterance(t) as unknown as SpeechSynthesisUtterance,
    voice: () => voice,
  });
  return { narrator, spoken, cancels: () => cancels };
};

test("the speech narrator passes text, rate and voice and forwards events", () => {
  const { narrator, spoken } = setup();
  const events: string[] = [];
  narrator.speak({ text: "Hello.", rate: 1.5, onStart: () => events.push("start"), onEnd: () => events.push("end"), onError: () => events.push("error") });
  const u = spoken[0];
  expect(u).toMatchObject({ text: "Hello.", rate: 1.5, lang: "en-GB" });
  u?.onstart?.();
  u?.onend?.();
  u?.onerror?.();
  expect(events).toEqual(["start", "end", "error"]);
  expect(narrator.gates).toBe(true);
});

test("after cancel, late events are dropped", () => {
  const { narrator, spoken, cancels } = setup();
  const events: string[] = [];
  const h = narrator.speak({ text: "x", rate: 1, onStart: () => events.push("start"), onEnd: () => events.push("end"), onError: () => {} });
  h.cancel();
  h.cancel();
  spoken[0]?.onend?.();
  expect(events).toEqual([]);
  expect(cancels()).toBe(1);
});

test("the silent narrator never holds the clock", () => {
  expect(silentNarrator.gates).toBe(false);
});

test("without speech synthesis the speech narrator is refused", () => {
  expect(() => createSpeechNarrator({ makeUtterance: () => ({}) as SpeechSynthesisUtterance })).toThrow("no speech synthesis");
});

/** An audio element the test drives by hand. */
class FakeAudio implements AudioElementLike {
  srcWrites = 0;
  private source = "";
  currentTime = 0;
  playbackRate = 1;
  paused = true;
  plays = 0;
  refuse = false;
  private readonly handlers = new Map<string, Set<() => void>>();
  get src(): string {
    return this.source;
  }
  set src(v: string) {
    this.srcWrites += 1;
    this.source = v;
  }
  play(): Promise<void> {
    this.plays += 1;
    if (this.refuse) return Promise.reject(new Error("NotAllowedError"));
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  addEventListener(type: string, h: () => void): void {
    const s = this.handlers.get(type) ?? new Set();
    s.add(h);
    this.handlers.set(type, s);
  }
  removeEventListener(type: string, h: () => void): void {
    this.handlers.get(type)?.delete(h);
  }
  fire(type: string): void {
    for (const h of [...(this.handlers.get(type) ?? [])]) h();
  }
  listeners(): number {
    let n = 0;
    for (const s of this.handlers.values()) n += s.size;
    return n;
  }
}

const trackRequest = (events: string[], over: Partial<TrackRequest> = {}): TrackRequest => ({
  src: "a.mp3",
  from: 2,
  rate: 1.25,
  onStart: () => events.push("start"),
  onEnd: () => events.push("end"),
  onError: () => events.push("error"),
  ...over,
});

test("the audio narrator sets the file, the place and the rate, and plays at once, inside the caller's act", () => {
  const audio = new FakeAudio();
  let made = 0;
  const n = createAudioNarrator({ makeAudio: () => (made += 1, audio) });
  const events: string[] = [];
  const h = n.track(trackRequest(events));
  // play() was called during track(): no await stands between the tap and the sound.
  expect([audio.plays, audio.src, audio.currentTime, audio.playbackRate]).toEqual([1, "a.mp3", 2, 1.25]);
  expect(h.time()).toBe(null);
  audio.fire("playing");
  audio.fire("playing");
  expect(events).toEqual(["start"]);
  audio.currentTime = 3.5;
  expect(h.time()).toBe(3.5);
  audio.fire("ended");
  expect(events).toEqual(["start", "end"]);
  expect(audio.listeners()).toBe(0);
  // One element, reused, and the same file is not loaded again.
  n.track(trackRequest([]));
  expect([made, audio.srcWrites]).toEqual([1, 1]);
});

test("a refused or broken file reports an error once; cancel pauses and drops late events", async () => {
  const audio = new FakeAudio();
  audio.refuse = true;
  const n = createAudioNarrator({ makeAudio: () => audio });
  const events: string[] = [];
  n.track(trackRequest(events));
  await Promise.resolve();
  await Promise.resolve();
  expect(events).toEqual(["error"]);
  audio.refuse = false;
  const later: string[] = [];
  const h = n.track(trackRequest(later, { src: "b.mp3" }));
  h.cancel();
  expect(audio.paused).toBe(true);
  audio.fire("playing");
  audio.fire("error");
  expect(later).toEqual([]);
  expect(audio.listeners()).toBe(0);
});

test("a new track stops the one before it", () => {
  const audio = new FakeAudio();
  const n = createAudioNarrator({ makeAudio: () => audio });
  const first: string[] = [];
  n.track(trackRequest(first));
  n.track(trackRequest([], { src: "b.mp3" }));
  audio.fire("ended");
  expect(first).toEqual([]);
});

test("the audio narrator speaks sentences through its speech part, or fails them at once without one", () => {
  const spoken: string[] = [];
  const speech = { gates: true, speak: (r: SpeakRequest) => (spoken.push(r.text), { cancel() {} }) };
  const n = createAudioNarrator({ makeAudio: () => new FakeAudio(), speech });
  n.speak({ text: "Hi.", rate: 1, onStart() {}, onEnd() {}, onError() {} });
  expect(spoken).toEqual(["Hi."]);
  const bare = createAudioNarrator({ makeAudio: () => new FakeAudio() });
  const events: string[] = [];
  bare.speak({ text: "x", rate: 1, onStart: () => events.push("start"), onEnd: () => events.push("end"), onError: () => events.push("error") });
  expect(events).toEqual(["error"]);
});

test("the auto narrator plays prepared audio, else silent captions; the browser's speech only when asked for", () => {
  // This test process has neither Audio nor speechSynthesis.
  expect(createAutoNarrator()).toBe(silentNarrator);
  const withAudio = createAutoNarrator({ makeAudio: () => new FakeAudio() });
  expect(withAudio.gates).toBe(true);
  expect(typeof withAudio.track).toBe("function");
  // A scene without prepared audio is not read by the browser: its sentences fail at once and captions run.
  expect(withAudio.speaksText).toBe(false);
  const failed: string[] = [];
  withAudio.speak({ text: "Hi.", rate: 1, onStart: () => failed.push("start"), onEnd() {}, onError: () => failed.push("error") });
  expect(failed).toEqual(["error"]);

  const spoken: string[] = [];
  const synth: SpeechSynthesisLike = { speak: (u) => void spoken.push(u.text), cancel() {}, getVoices: () => [] };
  const makeUtterance = (t: string) => new FakeUtterance(t) as unknown as SpeechSynthesisUtterance;
  // A page that has speech synthesis still gets silent captions by default, with or without audio.
  expect(createAutoNarrator({ synth, makeUtterance })).toBe(silentNarrator);
  const audioNoOptIn = createAutoNarrator({ synth, makeUtterance, makeAudio: () => new FakeAudio() });
  audioNoOptIn.speak({ text: "Not read.", rate: 1, onStart() {}, onEnd() {}, onError() {} });
  expect([audioNoOptIn.speaksText, spoken]).toEqual([false, []]);

  // The opt-in: speech for scenes without audio, as before.
  const speechOnly = createAutoNarrator({ browserSpeech: true, synth, makeUtterance });
  expect([speechOnly.gates, speechOnly.track, speechOnly.speaksText]).toEqual([true, undefined, true]);
  const both = createAutoNarrator({ browserSpeech: true, synth, makeUtterance, makeAudio: () => new FakeAudio() });
  both.speak({ text: "Read aloud.", rate: 1, onStart() {}, onEnd() {}, onError() {} });
  expect([typeof both.track, both.speaksText, spoken]).toEqual(["function", true, ["Read aloud."]]);
});
