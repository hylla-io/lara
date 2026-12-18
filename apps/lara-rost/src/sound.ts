/**
 * Plays a clip that is still being made, on a phone. iOS lets an audio element make sound only when play() is called
 * inside a person's tap; a play() after an awaited request is outside it and refused. So the tap first plays a
 * silent clip from this server on the element, at once, then the same element plays the made clip when it arrives.
 * The person is told the truth: "Playing", a refusal (the page's own play button then plays it, inside that tap), or
 * why it did not load. Nothing here moves focus or the scroll position: the pressed button keeps both.
 */

/** The parts of an HTMLAudioElement this uses, so tests pass a fake. */
export interface PlayerElement {
  src: string;
  readonly error: { readonly code: number } | null;
  play(): Promise<void> | undefined;
  pause(): void;
  addEventListener(type: string, listener: () => void): void;
}

export interface TapPlayerOptions {
  /** A same-origin silent clip (a page's policy may keep media to its own origin), such as "/silence.wav". */
  readonly silentSrc: string;
  /** Writes the status line. */
  readonly say: (text: string) => void;
  /** The HTTP status of a clip that failed to load; defaults to a HEAD request. */
  readonly status?: (url: string) => Promise<number>;
}

export interface TapPlayer {
  /** Call straight from the click handler, before any await. clip gives the made clip's URL. */
  play(label: string, clip: () => Promise<string> | string): Promise<void>;
}

/** What a refused play says; the dock's play button is the "play" it names. */
export const BLOCKED = "This browser blocked sound. Tap play.";

const nameOf = (error: unknown): string => (typeof error === "object" && error !== null ? String((error as { name?: unknown }).name) : "");

export function createTapPlayer(audio: PlayerElement, options: TapPlayerOptions): TapPlayer {
  const status = options.status ?? (async (url: string) => (await fetch(url, { method: "HEAD" })).status);
  /** The made clip now on the element, and its label; null while the silent clip is on it. */
  let want: { url: string; label: string; press: number } | null = null;
  let press = 0;
  let reported = -1;
  const onWanted = (): boolean => want !== null && audio.src.endsWith(want.url);

  const failed = async (): Promise<void> => {
    if (want === null || reported === want.press) return;
    const w = want;
    reported = w.press;
    const code = audio.error?.code;
    let http: number | null = null;
    try {
      http = await status(w.url);
    } catch {
      http = null;
    }
    if (want !== w) return;
    const media = code === undefined ? "" : ` (media error ${code})`;
    if (http === null) options.say(`The clip could not be loaded: the server did not answer${media}.`);
    else if (http >= 200 && http < 300) options.say(`The clip could not be loaded: the server sent it (HTTP ${http}) but this browser could not play it${media}.`);
    else options.say(`The clip could not be loaded: HTTP ${http}.`);
  };

  audio.addEventListener("playing", () => {
    if (onWanted() && want !== null) options.say(`Playing ${want.label}.`);
  });
  audio.addEventListener("error", () => {
    if (onWanted()) void failed();
  });
  audio.addEventListener("stalled", () => {
    if (onWanted()) options.say("The clip is slow to arrive; still waiting for it.");
  });

  return {
    async play(label, clip) {
      press += 1;
      const mine = press;
      want = null;
      // Inside the tap, before any await: this play() is what lets the element make sound later.
      audio.src = options.silentSrc;
      try {
        audio.play()?.catch(() => undefined);
      } catch {
        // A refusal here shows up again on the made clip's play, which says so.
      }
      const url = await clip();
      if (mine !== press) return;
      want = { url, label, press: mine };
      audio.src = url;
      try {
        await audio.play();
      } catch (error) {
        if (mine !== press) return;
        if (nameOf(error) === "NotAllowedError") {
          // Focus stays on the pressed button: moving it to the player would scroll the page to the player.
          options.say(BLOCKED);
          return;
        }
        // AbortError: a newer load replaced this one; anything else is a clip that did not load.
        if (nameOf(error) !== "AbortError") await failed();
      }
    },
  };
}
