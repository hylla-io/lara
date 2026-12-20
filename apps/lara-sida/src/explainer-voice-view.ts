/**
 * The voice of an explainer's player: one quiet line placed inside the player, right under Play (MountOptions.slot), so
 * it is on screen whenever Play is. With no narration made for the scene in the chosen voice it says "No voice yet."
 * beside one button, "Add voice: Heart, $0.0012", and a closed More that says where the captions go; pressing it
 * makes the narration (progress in the same place, "Making the voice: 7 of 19"), then the player plays with the
 * voice and the line says once what it cost. With one made it says which voice. A voice made for an earlier version
 * of the explainer is brought up to date by the server when the new sentences cost under a cent ("Updating the
 * voice: 3 of 24", then "Voice updated." once); else the line says so and offers "Update voice" at its price. "Change voice" opens a compact chooser below: the chosen voice first, the recommended few, the rest
 * behind chips; each row plays a sample and chooses; one small player stays at the top while the list scrolls.
 *
 * Sound starts inside the tap: Add voice unlocks the player's own audio element before any await, and a sample's
 * tap plays a silent clip from this origin on the sample element at once, then the sample on the same element.
 * Nothing here moves the scroll position; focus moves only when the button it was on goes away.
 */
import { type Answer, el } from "./dom.ts";
import { mediaSrc, needsMacWords } from "./transport.ts";
import {
  VOICE_NOT_SET_UP,
  addLabel,
  NO_VOICE_YET,
  OLDER_VOICE,
  updateLabel,
  UPDATING_PREFIX,
  updatingWords,
  voiceMadeWords,
  type MakeJob,
  API_EXPLAINER_CHOOSE,
  API_EXPLAINER_VOICE,
  API_EXPLAINER_VOICES,
  API_JOB,
  API_MAKE,
  API_SAMPLE,
  MAKE_FAILED,
  type NarrationWire,
  NO_ANSWER,
  progressWords,
  readJob,
  readList,
  readState,
  refusalWords,
  shownUnder,
  voiceLine,
  type VoiceList,
  type VoiceRow,
  type VoiceState,
} from "./explainer-voice.ts";
import { UNLOCK_SRC } from "./paj-choice.ts";

export interface VoiceViewOptions {
  /** The empty element under the player: the chooser opens there. */
  readonly root: HTMLElement;
  readonly get: (path: string) => Promise<Answer>;
  readonly post: (path: string, body: string) => Promise<Answer>;
  /** The player's narrator unlock: called inside the Add voice tap, before any await. */
  readonly unlock: () => void;
  /** Plays the scene with this narration (null: without); play is true right after it was made. */
  readonly useNarration: (narration: NarrationWire | null, play: boolean) => void;
  readonly pausePlayer: () => void;
  /** The element samples play on. */
  readonly sampleAudio: HTMLAudioElement;
  readonly wait?: (ms: number) => Promise<void>;
}

export interface ShowVoice {
  /** The kept explainer these sentences are of, so its made voice stays with it. */
  readonly explainer?: string;
  /** Make the narration at once (the explainer was just made with "With voice" on); it does not start playing. */
  readonly makeNow?: boolean;
}

export interface VoiceView {
  /** The line to place inside the player, under Play. */
  readonly line: HTMLElement;
  /** A scene opened: asks for its voice. */
  show(sentences: readonly string[], options?: ShowVoice): void;
  /** Opens the chooser alone, priced for these sentences (the making view's typical ones); chosen runs after Choose. */
  pick(sentences: readonly string[], chosen: () => void): void;
  /** Back to the list. */
  hide(): void;
  /** The player started: a sample stops. */
  pauseSample(): void;
}

const SVG_NS = "http://www.w3.org/2000/svg";
const PLAY = "M7 4.5v15l13-7.5z";
const PAUSE = "M7 4h3.5v16H7zM13.5 4H17v16h-3.5z";
function icon(d: string): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("class", "i ev-ico");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const p = document.createElementNS(SVG_NS, "path");
  p.setAttribute("d", d);
  svg.append(p);
  return svg;
}
const setIcon = (button: HTMLElement, d: string): void => button.querySelector("path")?.setAttribute("d", d);

/** Where a device remembers that the "not set up" line was said. */
const NOT_SET_UP_KEY = "lara-voice-not-set-up-said";
/** True the first time on this device (and remembers it); false after. Kept for the visit only when storage is closed. */
function sayOnce(key: string): boolean {
  try {
    if (localStorage.getItem(key) !== null) return false;
    localStorage.setItem(key, "1");
  } catch {
    // Storage closed: said on each visit.
  }
  return true;
}

const nameOfError = (e: unknown): string => (typeof e === "object" && e !== null ? String((e as { name?: unknown }).name) : "");

export function mountVoiceView(options: VoiceViewOptions): VoiceView {
  const wait = options.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const audio = options.sampleAudio;
  const root = options.root;

  const say = el("span", { class: "ev-say", attrs: { role: "status", "aria-live": "polite", tabindex: "-1" } });
  const add = el("button", { class: "btn ev-add", attrs: { type: "button" } });
  const change = el("button", { class: "btn quiet ev-change", text: "Change voice", attrs: { type: "button", "aria-expanded": "false", "aria-controls": "ev-pick" } });
  const where = el("p");
  const more = el("details", { class: "more ev-more" }, [el("summary", { text: "More" }), el("div", { class: "body" }, [where])]);
  const npName = el("b");
  const npNote = el("span");
  const npToggle = el("button", { class: "btn icon primary", attrs: { type: "button", "aria-label": "Pause" } }, [icon(PAUSE)]);
  const nowPlaying = el("div", { class: "nowplaying ev-np" }, [npToggle, el("span", { class: "t" }, [npName, npNote])]);
  const pin = el("ul", { class: "rows ev-pin", attrs: { "aria-label": "Your voice" } });
  const chips = el("div", { class: "chips ev-chips", attrs: { role: "group", "aria-label": "Show voices" } });
  const list = el("ul", { class: "rows ev-list", attrs: { "aria-label": "Other voices" } });
  const pickSay = el("p", { class: "ev-pick-say" });
  const pick = el("section", { class: "ev-pick", attrs: { id: "ev-pick", "aria-label": "Choose a voice" } }, [nowPlaying, pin, chips, list, pickSay]);
  const line = el("div", { class: "ev ev-line" }, [say, add, change, more]);
  root.replaceChildren(pick);

  let token = 0;
  let sentences: readonly string[] = [];
  let explainer: string | undefined;
  /** Said once in place of the usual line: what a voice just made cost, or that it was updated. */
  let note: string | null = null;
  let state: VoiceState | null = null;
  let voices: VoiceList | null = null;
  let press = 0;
  let sampling: string | null = null;
  /** Set while the chooser was opened alone (pick): what runs after Choose instead of asking for the scene's voice. */
  let afterChoose: (() => void) | null = null;

  /** The explainer the "not set up" line is said under; null when it was said before, on this device; undefined: not yet asked. */
  let notSetUpFor: string | null | undefined;
  const render = (): void => {
    line.hidden = state === null;
    add.hidden = true;
    more.hidden = true;
    change.hidden = true;
    if (state === null) return;
    if (!state.setUp) {
      // Said once on this device, under the first explainer it is true of; then left out: the captions follow the
      // picture, and the line would only repeat itself under every player.
      const here = explainer ?? "";
      if (notSetUpFor === undefined) notSetUpFor = sayOnce(NOT_SET_UP_KEY) ? here : null;
      if (notSetUpFor !== here) {
        line.hidden = true;
        return;
      }
      say.textContent = VOICE_NOT_SET_UP;
      return;
    }
    change.hidden = false;
    if (state.narration !== null) {
      say.textContent = note ?? voiceLine(state.voice.name);
      return;
    }
    if (state.updating !== undefined) {
      change.hidden = true;
      // From the first moment the line shows, it says what is happening; the job's own progress follows.
      if (!say.textContent?.startsWith(UPDATING_PREFIX)) say.textContent = updatingWords({ state: "making", total: state.updating.total, progress: [] });
      return;
    }
    say.textContent = state.older === true ? OLDER_VOICE : NO_VOICE_YET;
    add.textContent = (state.older === true ? updateLabel : addLabel)(state.voice.name, state.estimateUsd);
    add.hidden = false;
    where.textContent = state.where;
    more.hidden = false;
  };

  /** Follows a narration job in the line until it ends; the job as it ended, or null when the view moved on. */
  const follow = async (id: string, mine: number, words: (job: MakeJob) => string): Promise<MakeJob | null> => {
    for (;;) {
      await wait(400);
      if (mine !== token) return null;
      const job = readJob((await options.get(API_JOB + id)).body);
      if (mine !== token) return null;
      if (job === null || job.state === "failed") return job ?? { state: "failed", total: 0, progress: [] };
      say.textContent = words(job);
      if (job.state === "done") return job;
    }
  };

  const closePick = (): void => {
    pick.hidden = true;
    change.setAttribute("aria-expanded", "false");
    stopSample();
  };

  /** Asks for the scene's voice; play is true right after a narration was made. */
  const refresh = async (play: boolean): Promise<void> => {
    const mine = token;
    const answer = await options.post(API_EXPLAINER_VOICE, JSON.stringify(explainer === undefined ? { sentences } : { sentences, explainer }));
    if (mine !== token) return;
    const read = answer.status === 200 ? readState(answer.body) : null;
    if (read === null) {
      // The page plays on as silent captions; the line says why there is no voice.
      state = { setUp: false, voice: { id: "", name: "" }, message: answer.status === null ? NO_ANSWER : MAKE_FAILED };
      render();
      return;
    }
    const before = state;
    state = read;
    render();
    const had = before !== null && before.setUp ? before.narration : null;
    const now = read.setUp ? read.narration : null;
    if (play || had?.id !== now?.id) options.useNarration(now, play && now !== null);
    if (read.setUp && read.narration === null && read.updating !== undefined) {
      // The server brings the voice up to date (it costs under a cent): progress here, then "Voice updated." once.
      say.textContent = updatingWords({ state: "making", total: read.updating.total, progress: [] });
      const job = await follow(read.updating.id, mine, updatingWords);
      if (job === null) return;
      if (job.state === "failed") {
        const { updating: _gone, ...rest } = read;
        state = rest;
        render();
        say.textContent = MAKE_FAILED;
        return;
      }
      note = updatingWords(job);
      await refresh(false);
    }
  };

  const make = async (play = true): Promise<void> => {
    if (state === null || !state.setUp) return;
    const mine = token;
    const { voice, estimateUsd } = state;
    add.hidden = true;
    more.hidden = true;
    say.textContent = "Making the voice.";
    // The pressed button went away: focus stays near, on the line that reports progress.
    if (play) say.focus({ preventScroll: true });
    const started = await options.post(API_MAKE, JSON.stringify({ voice: voice.id, sentences, confirm: { estimateUsd } }));
    if (mine !== token) return;
    const id = started.status === 202 && typeof (started.body as { id?: unknown } | null)?.id === "string" ? (started.body as { id: string }).id : null;
    if (id === null) {
      const words = refusalWords(started.status, started.body);
      await refresh(false);
      if (mine === token) say.textContent = words;
      return;
    }
    const job = await follow(id, mine, progressWords);
    if (job === null) return;
    if (job.state === "failed") {
      await refresh(false);
      if (mine === token) say.textContent = MAKE_FAILED;
      return;
    }
    // What it really cost is said once, in the line, until another scene is opened.
    note = voiceMadeWords(job.chargedUsd);
    await refresh(play);
  };

  add.addEventListener("click", () => {
    // Inside the tap, before any await: the player's audio element may make sound later.
    options.unlock();
    options.pausePlayer();
    void make();
  });

  // ---- the chooser ----
  const showNp = (name: string, note: string): void => {
    npToggle.hidden = false;
    npName.textContent = name;
    npNote.textContent = note;
  };
  const markPlaying = (): void => {
    for (const row of pick.querySelectorAll<HTMLElement>(".voice")) row.classList.toggle("on", row.dataset.voice === sampling);
  };
  /** The small player keeps its place while the chooser is open, so a sample never moves the list. */
  const idleNp = (): void => {
    npToggle.hidden = true;
    npName.textContent = "Samples";
    npNote.textContent = "Press play on a voice to hear it.";
  };
  function stopSample(): void {
    press += 1;
    audio.pause();
    sampling = null;
    idleNp();
    markPlaying();
  }
  audio.addEventListener("playing", () => {
    if (sampling !== null) npNote.textContent = "Sample";
    npToggle.setAttribute("aria-label", "Pause");
    setIcon(npToggle, PAUSE);
  });
  audio.addEventListener("pause", () => {
    npToggle.setAttribute("aria-label", "Play");
    setIcon(npToggle, PLAY);
  });
  audio.addEventListener("error", () => {
    if (sampling !== null && !audio.src.endsWith(UNLOCK_SRC)) npNote.textContent = "The sample could not be played.";
  });
  npToggle.addEventListener("click", () => {
    if (audio.paused) {
      options.pausePlayer();
      audio.play()?.catch(() => undefined);
    } else audio.pause();
  });

  const sample = async (row: VoiceRow): Promise<void> => {
    if (voices === null) return;
    press += 1;
    const mine = press;
    options.pausePlayer();
    sampling = row.voice;
    markPlaying();
    showNp(row.name, "Getting the sample.");
    // Inside the tap, before any await: this play() is what lets the element play the sample when it comes.
    audio.src = UNLOCK_SRC;
    try {
      audio.play()?.catch(() => undefined);
    } catch {
      // A refusal shows again on the sample's own play, which says so.
    }
    const answer = await options.post(API_SAMPLE, JSON.stringify({ voice: row.voice, text: voices.sampleText, confirm: { estimateUsd: row.sampleUsd } }));
    if (mine !== press) return;
    const url = answer.status === 200 ? (answer.body as { audio?: unknown } | null)?.audio : undefined;
    if (typeof url !== "string") {
      npNote.textContent = refusalWords(answer.status, answer.body);
      return;
    }
    // Inside Zephium the clip's bytes come through the host; a browser loads the path as it is.
    const src = await mediaSrc(url);
    if (mine !== press) return;
    if (src === null) {
      npNote.textContent = needsMacWords("The sample cannot play inside ro yet.");
      return;
    }
    audio.src = src;
    try {
      await audio.play();
    } catch (e) {
      if (mine !== press) return;
      if (nameOfError(e) === "NotAllowedError") npNote.textContent = "This browser blocked sound. Press play.";
      else if (nameOfError(e) !== "AbortError") npNote.textContent = "The sample could not be played.";
    }
  };

  const choose = async (row: VoiceRow, button: HTMLButtonElement): Promise<void> => {
    button.disabled = true;
    const answer = await options.post(API_EXPLAINER_CHOOSE, JSON.stringify({ voice: row.voice }));
    button.disabled = false;
    if (answer.status !== 200) {
      pickSay.textContent = answer.status === null ? NO_ANSWER : "That voice could not be chosen just now.";
      return;
    }
    closePick();
    if (afterChoose !== null) {
      afterChoose();
      return;
    }
    change.focus({ preventScroll: true });
    await refresh(false);
  };

  const rowView = (row: VoiceRow, chosen: boolean): HTMLLIElement => {
    const play = el("button", { class: "btn icon", attrs: { type: "button", "aria-label": "Play a sample of " + row.name, "data-action": "sample" } }, [icon(PLAY)]);
    play.addEventListener("click", () => void sample(row));
    const end: HTMLElement = chosen
      ? el("span", { class: "end", text: "Your voice" })
      : el("button", { class: "btn", text: "Choose", attrs: { type: "button", "aria-label": "Choose " + row.name, "data-action": "choose" } });
    if (end instanceof HTMLButtonElement) end.addEventListener("click", () => void choose(row, end));
    return el("li", { attrs: { "data-filter": row.filter } }, [
      el("div", { class: "voice", attrs: { "data-voice": row.voice } }, [el("span", { class: "t" }, [el("b", { text: row.name }), el("span", { text: row.about })]), play, end]),
    ]);
  };

  const filterTo = (key: string): void => {
    for (const c of chips.querySelectorAll<HTMLButtonElement>("button")) c.setAttribute("aria-pressed", String(c.dataset.key === key));
    for (const li of list.querySelectorAll<HTMLLIElement>("li")) li.hidden = !shownUnder(li.dataset.filter ?? "", key);
  };

  const openPick = async (): Promise<void> => {
    pick.hidden = false;
    change.setAttribute("aria-expanded", "true");
    idleNp();
    pin.replaceChildren();
    list.replaceChildren();
    chips.replaceChildren();
    pickSay.textContent = "Getting the voices.";
    const mine = token;
    const answer = await options.post(API_EXPLAINER_VOICES, JSON.stringify({ sentences }));
    if (mine !== token || pick.hidden) return;
    voices = answer.status === 200 ? readList(answer.body) : null;
    if (voices === null) {
      pickSay.textContent = answer.status === null ? NO_ANSWER : "The voices could not be listed just now.";
      return;
    }
    pickSay.textContent = "";
    const chosen = voices.chosen;
    pin.replaceChildren(...voices.rows.filter((r) => r.voice === chosen).map((r) => rowView(r, true)));
    list.replaceChildren(...voices.rows.filter((r) => r.voice !== chosen).map((r) => rowView(r, false)));
    chips.replaceChildren(
      ...voices.chips.map((c) => {
        const b = el("button", { class: "chip", attrs: { type: "button", "data-key": c.key, "aria-pressed": "false" } }, [c.label + " ", el("span", { class: "n", text: String(c.count) })]);
        b.addEventListener("click", () => filterTo(c.key));
        return b;
      }),
    );
    filterTo(voices.chips[0]?.key ?? "all");
  };

  change.addEventListener("click", () => {
    if (pick.hidden) void openPick();
    else closePick();
  });

  pick.hidden = true;
  line.hidden = true;
  // The root holds only the chooser, which opens on request.
  root.hidden = false;

  return {
    line,
    show(next, opts = {}) {
      token += 1;
      sentences = next;
      explainer = opts.explainer;
      afterChoose = null;
      note = null;
      state = null;
      voices = null;
      closePick();
      render();
      const mine = token;
      void refresh(false).then(() => {
        // Made with "With voice" on: the narration is made now, at the price the line shows; nothing starts playing.
        if (opts.makeNow === true && mine === token && state !== null && state.setUp && state.narration === null && state.updating === undefined) void make(false);
      });
    },
    pick(next, chosen) {
      token += 1;
      sentences = next;
      afterChoose = chosen;
      voices = null;
      void openPick();
    },
    hide() {
      token += 1;
      state = null;
      note = null;
      closePick();
      render();
    },
    pauseSample() {
      if (!audio.paused) audio.pause();
    },
  };
}
