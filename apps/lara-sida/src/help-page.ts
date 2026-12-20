/**
 * The Help page (/help.html): the tutorials that ship with Lära, listed sparsely, and a player for one. The text of
 * every tutorial is in the page itself (help-catalog.ts, made from tutorials/*.ts); the videos, stills and narration are
 * files under /help/media/, made by bun run tutorials, and read through <track> and <video>/<audio>/<img> elements, so
 * the applet's bundle needs no fetch for them. The narration plays beside the video, in step with it, unless the video
 * carries it. With reduced motion, or when a video does not play, the tutorial is shown as text with its stills.
 */
import { HELP_TUTORIALS, type HelpTutorial } from "./help-catalog.ts";
import { captionAt, chapterAt, clockText, HELP_INDEX, helpHash, type HelpMedia, helpRoute, type HelpRoute, lengthWords, narrationAt, NOT_MADE, parseHelpIndex, REBUILDING, SPEEDS, speedLabel, type TimedText } from "./help-data.ts";
import { HELP_PAGE } from "./help-row.ts";
import { mountShell } from "./shell.ts";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const shell = mountShell({ place: "settings", trail: [{ label: "Help" }] });
// Help is its own row in the menu: it is the current one here, not Settings.
for (const a of shell.panel.querySelectorAll("a[aria-current]")) if (a.getAttribute("href") !== HELP_PAGE) a.removeAttribute("aria-current");

const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const CC_KEY = "lara-help-captions";

const listView = $("help-list-view");
const oneView = $("help-one");
const watchBox = $("help-watch");
const readBox = $("help-read");
const video = $<HTMLVideoElement>("tut-video");
const still = $<HTMLImageElement>("tut-still");
const cap = $("tut-cap");
const play = $<HTMLButtonElement>("tut-play");
const pos = $<HTMLInputElement>("tut-pos");
const time = $("tut-time");
const cc = $<HTMLButtonElement>("tut-cc");
const speedSeg = $("tut-speed");
const chaptersList = $("tut-chapters");
const loaders = $("tut-loaders");
const stage = $("tut-stage");
const opts = document.querySelector(".tut-opts") as HTMLElement;
const voice = document.createElement("audio");
voice.preload = "auto";
loaders.append(voice);

function make<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Readonly<Record<string, string>> = {}, children: readonly (Node | string)[] = []): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...children);
  return n;
}

/** Cues of a WebVTT file, read by the browser through a hidden track: no fetch. Null when it does not load. */
function loadCues(src: string, kind: "metadata" | "captions"): Promise<TextTrackCueList | null> {
  return new Promise((done) => {
    const holder = make("audio", { preload: "none" });
    const track = make("track", { kind });
    holder.append(track);
    loaders.append(holder);
    let settled = false;
    const end = (cues: TextTrackCueList | null) => {
      if (settled) return;
      settled = true;
      done(cues);
    };
    track.addEventListener("load", () => end(track.track.cues));
    track.addEventListener("error", () => end(null));
    track.src = src;
    track.track.mode = "hidden";
    // A browser that never loads a track of an empty element must not leave the page waiting.
    setTimeout(() => end(track.track.cues && track.track.cues.length > 0 ? track.track.cues : null), 6000);
  });
}

let index: ReadonlyMap<string, HelpMedia> | null | undefined;
const indexLoaded: Promise<ReadonlyMap<string, HelpMedia> | null> = loadCues(HELP_INDEX, "metadata").then((cues) => {
  const first = cues?.[0] as VTTCue | undefined;
  index = first === undefined ? null : parseHelpIndex(first.text);
  return index;
});

// ---- the list ------------------------------------------------------------------------------------

function renderList(): void {
  const made = index ?? new Map<string, HelpMedia>();
  const note = $("help-not-made");
  note.hidden = made.size > 0 || index === undefined;
  note.textContent = NOT_MADE;
  $("help-list").replaceChildren(
    ...HELP_TUTORIALS.map((t) => {
      const m = made.get(t.id);
      const title = make("b", {}, [t.title]);
      const line = make("span", {}, [t.rebuilding ? REBUILDING : t.summary]);
      const text = make("span", { class: "t" }, [title, line]);
      if (t.rebuilding) return make("li", {}, [make("div", { class: "row" }, [text])]);
      const thumb = m === undefined ? [] : [make("img", { class: "help-thumb", src: m.poster, alt: "", width: "112", height: "78", loading: "lazy" })];
      // How long it plays: the video's length once made, else about as long as its narration.
      const end = make("span", { class: "help-row-end", "aria-hidden": "true" }, [m === undefined ? clockText(t.estimateMs) : m.length]);
      const route: HelpRoute = { view: reduced || m === undefined ? "read" : "watch", id: t.id };
      const name = t.title + (m === undefined ? ", as text, about " + lengthWords(t.estimateMs) : ", " + lengthWords(m.durationMs));
      return make("li", {}, [make("a", { class: "row", href: HELP_PAGE + helpHash(route), "aria-label": name }, [...thumb, text, end])]);
    }),
  );
}

// ---- one tutorial ----------------------------------------------------------------------------------

let current: { t: HelpTutorial; m: HelpMedia | null; cues: TimedText[] } | null = null;
let mode: "video" | "stills" = "video";
let playing = false;
let rate = 1;
let clockMs = 0;
let tickAt = 0;
let ticker = 0;

const durationOf = (): number => current?.m?.durationMs ?? 0;
const nowMs = (): number => (mode === "video" ? video.currentTime * 1000 : clockMs);
const narrationApart = (): boolean => mode === "stills" || current?.m?.video?.withNarration !== true;

function captionsOn(): boolean {
  try {
    return localStorage.getItem(CC_KEY) !== "off";
  } catch {
    return true;
  }
}

function showCaptions(on: boolean): void {
  cc.setAttribute("aria-checked", String(on));
  try {
    localStorage.setItem(CC_KEY, on ? "on" : "off");
  } catch {
    // Kept for this visit only.
  }
  draw();
}

/** Puts the narration where the video is: the clip of this chapter at its offset, or quiet. */
function syncVoice(): void {
  if (current?.m === null || current === null) return;
  if (!narrationApart() || !playing) {
    if (!voice.paused) voice.pause();
    return;
  }
  const n = narrationAt(current.m.chapters, nowMs());
  if (n === null) {
    if (!voice.paused) voice.pause();
    return;
  }
  voice.playbackRate = rate;
  if (voice.dataset.src !== n.src) {
    voice.dataset.src = n.src;
    voice.src = n.src;
    voice.currentTime = n.offsetMs / 1000;
  } else if (Math.abs(voice.currentTime * 1000 - n.offsetMs) > 350) voice.currentTime = n.offsetMs / 1000;
  if (voice.paused) void voice.play().catch(() => undefined);
}

function draw(): void {
  if (current?.m == null) return;
  const m = current.m;
  const t = nowMs();
  const i = chapterAt(m.chapters, t);
  if (mode === "stills") {
    const src = m.chapters[i]!.still;
    if (still.getAttribute("src") !== src) still.src = src;
  }
  const words = captionsOn() ? captionAt(current.cues, t) : "";
  cap.textContent = words;
  cap.hidden = words === "";
  pos.value = String(Math.round(t));
  pos.setAttribute("aria-valuetext", clockText(t) + " of " + m.length);
  time.textContent = clockText(t) + " / " + m.length;
  for (const [k, li] of [...chaptersList.children].entries()) {
    const b = li.firstElementChild;
    if (k === i) b?.setAttribute("aria-current", "true");
    else b?.removeAttribute("aria-current");
  }
}

function setPlaying(on: boolean): void {
  playing = on;
  // The round Play every player has (lara.css .play-btn): its sign shows what a press does, its name says it.
  play.textContent = on ? "❚❚" : "▶";
  play.setAttribute("aria-label", on ? "Pause" : "Play");
  clearInterval(ticker);
  if (on) {
    tickAt = performance.now();
    ticker = window.setInterval(tick, 100);
  }
  syncVoice();
  draw();
}

function tick(): void {
  const now = performance.now();
  if (mode === "stills" && playing) {
    clockMs = Math.min(durationOf(), clockMs + (now - tickAt) * rate);
    if (clockMs >= durationOf()) setPlaying(false);
  }
  tickAt = now;
  syncVoice();
  draw();
}

function seek(ms: number): void {
  const t = Math.max(0, Math.min(durationOf(), ms));
  if (mode === "video") video.currentTime = t / 1000;
  else clockMs = t;
  syncVoice();
  draw();
}

function toStills(): void {
  if (mode === "stills" || current?.m == null) return;
  const t = nowMs();
  mode = "stills";
  video.pause();
  video.hidden = true;
  still.hidden = false;
  clockMs = t;
  draw();
}

play.addEventListener("click", () => {
  if (current?.m == null) return;
  const m = current.m;
  if (playing) {
    if (mode === "video") video.pause();
    setPlaying(false);
    return;
  }
  // From the start, skip the page loading before the first chapter; from the end, start again.
  const first = m.chapters[0]!.startMs;
  if (nowMs() >= m.durationMs - 200 || nowMs() < first - 600) seek(Math.max(0, first - 300));
  if (mode === "video") {
    video.playbackRate = rate;
    void video.play().catch(() => toStills());
  }
  // Inside the press: a browser lets sound start only from a person's tap.
  setPlaying(true);
});
video.addEventListener("pause", () => {
  if (mode === "video" && playing && !video.seeking) setPlaying(false);
});
video.addEventListener("ended", () => setPlaying(false));
video.addEventListener("seeked", () => {
  syncVoice();
  draw();
});
video.addEventListener("timeupdate", draw);
video.addEventListener("error", toStills);
pos.addEventListener("input", () => seek(Number(pos.value)));
cc.addEventListener("click", () => showCaptions(cc.getAttribute("aria-checked") !== "true"));

for (const s of SPEEDS) {
  const b = make("button", { type: "button", "aria-pressed": String(s === 1) }, [speedLabel(s)]);
  b.addEventListener("click", () => {
    rate = s;
    video.playbackRate = s;
    voice.playbackRate = s;
    for (const x of speedSeg.children) x.setAttribute("aria-pressed", String(x === b));
  });
  speedSeg.append(b);
}

$("tut-to-read").addEventListener("click", () => go({ view: "read", id: current!.t.id }));
$("tut-to-watch").addEventListener("click", () => go({ view: "watch", id: current!.t.id }));

async function open(t: HelpTutorial, view: "watch" | "read"): Promise<void> {
  const made = await indexLoaded;
  const m = made?.get(t.id) ?? null;
  const want = m === null ? "read" : view;
  if (current?.t.id !== t.id) {
    if (playing) {
      video.pause();
      setPlaying(false);
    }
    current = { t, m, cues: [] };
    $("help-one-h").textContent = t.title;
    $("help-one-line").textContent = t.summary;
    // Try it: the real place the tutorial shows, one quiet link (Play stays the one primary action).
    const tryIt = $<HTMLAnchorElement>("tut-try");
    tryIt.hidden = t.tryIt === null;
    if (t.tryIt !== null) {
      tryIt.href = t.tryIt.href;
      tryIt.textContent = "Try it: " + t.tryIt.label;
    }
    if (m !== null) {
      mode = m.video === null ? "stills" : "video";
      video.hidden = mode !== "video";
      still.hidden = mode === "video";
      still.alt = "";
      if (m.video !== null) {
        video.poster = m.poster;
        video.src = m.video.src;
      } else video.removeAttribute("src");
      clockMs = 0;
      pos.max = String(m.durationMs);
      chaptersList.replaceChildren(
        ...m.chapters.map((c, i) => {
          const b = make("button", { type: "button", class: "row" }, [make("span", { class: "t" }, [make("b", {}, [i + 1 + ". " + c.title])]), make("span", { class: "end" }, [clockText(c.startMs)])]);
          b.addEventListener("click", () => {
            seek(c.startMs);
            if (mode === "video" && playing) void video.play().catch(() => toStills());
          });
          return make("li", {}, [b]);
        }),
      );
      const cues = await loadCues(m.captions, "captions");
      current.cues = cues === null ? [] : [...cues].map((c) => ({ startMs: c.startTime * 1000, endMs: c.endTime * 1000, text: (c as VTTCue).text }));
      draw();
    }
    $("tut-steps").replaceChildren(
      ...t.steps.map((s, i) => {
        const shot = m?.chapters[i]?.still;
        return make("li", {}, [make("p", {}, [make("b", {}, [i + 1 + "."]), s.say]), ...(shot === undefined ? [] : [make("img", { src: shot, alt: "", loading: "lazy" })])]);
      }),
    );
  }
  watchBox.hidden = want !== "watch";
  readBox.hidden = want !== "read";
  $("help-list-view").closest("main")?.classList.toggle("watching", want === "watch");
  $("tut-to-watch").hidden = m === null;
  const note = $("help-read-note");
  note.hidden = m !== null;
  note.textContent = NOT_MADE;
  if (want === "read" && playing) {
    if (mode === "video") video.pause();
    setPlaying(false);
  }
  shell.trail([{ label: "Help", href: HELP_PAGE }, { label: t.title }]);
  document.title = t.title + " · Help · Lära";
  refit();
}

function go(route: HelpRoute): void {
  const hash = helpHash(route);
  if (location.hash !== hash) history.pushState(null, "", HELP_PAGE + hash);
  void show(route);
}

async function show(route: HelpRoute): Promise<void> {
  const t = route.view === "list" ? undefined : HELP_TUTORIALS.find((x) => x.id === route.id && !x.rebuilding);
  if (route.view === "list" || t === undefined) {
    if (playing) {
      video.pause();
      setPlaying(false);
    }
    oneView.hidden = true;
    listView.hidden = false;
    $("help-list-view").closest("main")?.classList.remove("watching");
    shell.trail([{ label: "Help" }]);
    document.title = "Help · Lära";
    renderList();
    await indexLoaded;
    renderList();
    return;
  }
  listView.hidden = true;
  oneView.hidden = false;
  await open(t, route.view);
  $("help-one-h").setAttribute("tabindex", "-1");
  $("help-one-h").focus({ preventScroll: false });
}

// ---- the player fits the screen -------------------------------------------------------------------

/** The video's shape, width over height: the tutorials are recorded at the iPad's 1180 by 820 until the file says. */
let aspect = 1180 / 820;

/**
 * The player sized so that, at the top of the page, the title, the video with its captions, and the controls under it
 * all show at once: on a wide screen the video would otherwise span the width and push the title off the top. The
 * width is what the height left over allows (never wider than the column); the controls follow that width.
 */
function fit(): void {
  const one = $("help-one");
  one.style.maxWidth = "";
  one.style.marginInline = "";
  if (watchBox.hidden || oneView.hidden) return;
  const view = $("main");
  for (let pass = 0; pass < 2; pass++) {
    const top = view.getBoundingClientRect().top - view.scrollTop;
    const s = stage.getBoundingClientRect();
    const above = s.top - top;
    const below = opts.getBoundingClientRect().bottom - s.bottom;
    const room = view.clientHeight - above - below - 16;
    const column = one.clientWidth;
    const w = Math.max(280, Math.min(column, Math.floor(room * aspect)));
    one.style.maxWidth = w + "px";
    one.style.marginInline = "auto";
  }
}

const refit = (): void => {
  requestAnimationFrame(fit);
};
video.addEventListener("loadedmetadata", () => {
  if (video.videoWidth > 0 && video.videoHeight > 0) aspect = video.videoWidth / video.videoHeight;
  refit();
});
still.addEventListener("load", () => {
  if (mode === "stills" && still.naturalWidth > 0 && still.naturalHeight > 0) aspect = still.naturalWidth / still.naturalHeight;
  refit();
});
window.addEventListener("resize", refit);
void document.fonts?.ready.then(refit);

showCaptions(captionsOn());
window.addEventListener("popstate", () => void show(helpRoute(location.hash)));
window.addEventListener("hashchange", () => void show(helpRoute(location.hash)));
void show(helpRoute(location.hash));
