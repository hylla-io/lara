import { expect, test } from "bun:test";
import { BLOCKED, createTapPlayer, type PlayerElement } from "./sound.ts";

class FakeAudio implements PlayerElement {
  src = "";
  controls = false;
  error: { code: number } | null = null;
  focused = 0;
  /** The src at each play() call. */
  plays: string[] = [];
  refuse: (src: string) => Error | null = () => null;
  private listeners = new Map<string, (() => void)[]>();
  play(): Promise<void> {
    this.plays.push(this.src);
    const e = this.refuse(this.src);
    return e === null ? Promise.resolve() : Promise.reject(e);
  }
  pause(): void {}
  focus(): void {
    this.focused += 1;
  }
  addEventListener(type: string, listener: () => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  fire(type: string): void {
    for (const l of this.listeners.get(type) ?? []) l();
  }
}

const named = (name: string): Error => Object.assign(new Error(name), { name });
const later = <T,>() => {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
};
const tick = () => new Promise((r) => setTimeout(r, 0));

test("play() starts the element with the silent clip inside the tap, before the clip's request answers", async () => {
  const audio = new FakeAudio();
  const said: string[] = [];
  const player = createTapPlayer(audio, { silentSrc: "/silence.wav", say: (t) => said.push(t) });
  const clip = later<string>();
  const done = player.play("Nova", () => clip.promise);
  // Synchronously, in the same task as the click: the element is already playing the silent clip.
  expect(audio.plays).toEqual(["/silence.wav"]);
  clip.resolve("/audio/a.mp3");
  await done;
  // The same element, given the made clip, is played again.
  expect(audio.plays).toEqual(["/silence.wav", "/audio/a.mp3"]);
  audio.fire("playing");
  expect(said.at(-1)).toBe("Playing Nova.");
});

test("the silent clip playing says nothing; only the made clip's playing event says Playing", async () => {
  const audio = new FakeAudio();
  const said: string[] = [];
  const player = createTapPlayer(audio, { silentSrc: "/silence.wav", say: (t) => said.push(t) });
  const clip = later<string>();
  const done = player.play("Nova", () => clip.promise);
  audio.fire("playing");
  expect(said).toEqual([]);
  clip.resolve("/audio/a.mp3");
  await done;
});

test("a play the browser still refuses says so in plain words and leaves focus and the native controls alone", async () => {
  const audio = new FakeAudio();
  audio.refuse = (src) => (src === "/audio/a.mp3" ? named("NotAllowedError") : null);
  const said: string[] = [];
  const player = createTapPlayer(audio, { silentSrc: "/silence.wav", say: (t) => said.push(t) });
  await player.play("Nova", async () => "/audio/a.mp3");
  // Moving focus to the player scrolled the phone's page up to it; the pressed button keeps focus now.
  expect(audio.focused).toBe(0);
  expect(audio.controls).toBe(false);
  expect(said.at(-1)).toBe(BLOCKED);
  expect(BLOCKED).toBe("This browser blocked sound. Tap play.");
});

test("a clip that does not load says why, with the server's status", async () => {
  const audio = new FakeAudio();
  const said: string[] = [];
  const player = createTapPlayer(audio, { silentSrc: "/silence.wav", say: (t) => said.push(t), status: async () => 404 });
  await player.play("Nova", async () => "/audio/a.mp3");
  audio.error = { code: 4 };
  audio.fire("error");
  await tick();
  expect(said.at(-1)).toBe("The clip could not be loaded: HTTP 404.");
});

test("a clip the server sends but the browser cannot play names the media error", async () => {
  const audio = new FakeAudio();
  audio.refuse = (src) => (src === "/audio/a.mp3" ? named("NotSupportedError") : null);
  const said: string[] = [];
  const player = createTapPlayer(audio, { silentSrc: "/silence.wav", say: (t) => said.push(t), status: async () => 200 });
  audio.error = { code: 4 };
  await player.play("Nova", async () => "/audio/a.mp3");
  await tick();
  expect(said.at(-1)).toBe("The clip could not be loaded: the server sent it (HTTP 200) but this browser could not play it (media error 4).");
});

test("a stalled load says it is waiting; a refused silent clip is no failure", async () => {
  const audio = new FakeAudio();
  audio.refuse = (src) => (src === "/silence.wav" ? named("AbortError") : null);
  const said: string[] = [];
  const player = createTapPlayer(audio, { silentSrc: "/silence.wav", say: (t) => said.push(t) });
  await player.play("Nova", async () => "/audio/a.mp3");
  expect(said).toEqual([]);
  audio.fire("stalled");
  expect(said.at(-1)).toBe("The clip is slow to arrive; still waiting for it.");
});

test("a newer press wins: an older clip that arrives late is not played", async () => {
  const audio = new FakeAudio();
  const player = createTapPlayer(audio, { silentSrc: "/silence.wav", say: () => undefined });
  const slow = later<string>();
  const first = player.play("A", () => slow.promise);
  await player.play("B", async () => "/audio/b.mp3");
  slow.resolve("/audio/a.mp3");
  await first;
  expect(audio.plays).toEqual(["/silence.wav", "/silence.wav", "/audio/b.mp3"]);
});
