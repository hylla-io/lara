import { expect, test } from "bun:test";
import { createSpeechNarrator, silentNarrator, type SpeechSynthesisLike } from "./narrator.ts";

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
