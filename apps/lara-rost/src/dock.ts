/**
 * The player dock both voice pages share: one row fixed under the top bar, so it stays in view while the long list
 * scrolls. It holds the page's one audio element, a play or pause button, a thin progress line, the voice now
 * playing and the status line (the only live region in it).
 *
 * Fixed, not sticky: a sticky element stays in the page's flow, so a status line that grows to two lines would push
 * the list under the reader's finger. A fixed dock never moves the list; a spacer of its height keeps the top of the
 * page clear, and scroll-padding keeps a focused row out from under it. It sits at the top, under the bar, on every
 * width: the reader looks there for it, and the bottom edge on a phone belongs to the browser's own toolbar.
 *
 * wireDock and markPlaying are plain script (no imports, nothing typed inside their bodies), so the chooser's page
 * script carries their source as text and the make page's bundle imports them.
 */

const PLAY_ICON = "\u{25B6}\u{FE0E}";

/** The dock's markup; audioId names its audio element ("player" on the chooser, "sample" on the make page). */
export function dockHtml(audioId: string): string {
  return `<div class="dock-space" aria-hidden="true"></div>
<section class="dock" id="dock" aria-label="Sample player">
<div class="dock-in">
<button type="button" class="h-btn dock-toggle" id="dock-toggle" aria-label="Play" disabled><span class="dock-icon" aria-hidden="true">${PLAY_ICON}</span></button>
<div class="dock-text"><p class="dock-name" id="dock-name"><span id="dock-voice">No voice playing yet</span><span class="dock-model" id="dock-model"></span></p><p id="status" class="h-status dock-status" role="status" aria-live="polite"></p></div>
<audio id="${audioId}" preload="none"></audio>
</div>
<div class="dock-line" aria-hidden="true"><i id="dock-bar"></i></div>
</section>`;
}

/** The dock's styles, added to each page's own style block (house.css stays the site's copy). */
export const DOCK_CSS = `
:root { --dock-top: calc(60px + var(--sat)); --dock-h: 60px; }
html { scroll-padding-top: calc(var(--dock-top) + var(--dock-h) + 8px); }
.dock-space { height: var(--dock-h); }
.dock { position: fixed; z-index: 19; top: var(--dock-top); left: 0; right: 0; min-height: var(--dock-h); padding: 0 var(--sar) 0 var(--sal);
  background: color-mix(in srgb, var(--bg) 92%, transparent); -webkit-backdrop-filter: saturate(1.4) blur(14px); backdrop-filter: saturate(1.4) blur(14px);
  border-bottom: 1px solid var(--line); }
.dock-in { display: flex; align-items: center; gap: 12px; max-width: 1180px; margin: 0 auto; padding: 7px 12px; }
.dock-toggle { flex: none; width: 46px; min-width: 46px; height: 46px; padding: 0; border-radius: 50%; }
.dock-icon { font-size: 16px; line-height: 1; }
.dock-text { min-width: 0; flex: 1 1 auto; }
.dock-name { margin: 0; font-weight: 600; color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.dock-status { min-height: 0; font-size: 14px; }
.dock audio { display: none; }
.dock-line { position: absolute; left: 0; right: 0; bottom: -1px; height: 3px; overflow: hidden; }
.dock-line i { display: block; height: 100%; background: var(--accent); transform: scaleX(0); transform-origin: left; }
@media (max-width: 699px) { .dock-model { display: none; } }
@media (prefers-reduced-motion: no-preference) { .dock-line i { transition: transform .25s linear; } }
`;

/** The parts of the audio element the dock reads. */
export interface DockAudio {
  readonly paused: boolean;
  readonly ended: boolean;
  readonly currentTime: number;
  readonly duration: number;
  play(): Promise<void> | undefined;
  pause(): void;
  addEventListener(type: string, listener: () => void): void;
}

/** The parts of the button and the progress line the dock writes. */
export interface DockToggle {
  disabled: boolean;
  readonly firstElementChild: { textContent: string | null } | null;
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: () => void): void;
}

/**
 * Wires the play or pause button and the progress line to the audio element. The button's play() runs inside the
 * tap, so a browser that refused the clip's own play plays it from here. blocked() reports a refusal.
 */
export function wireDock(audio: DockAudio, toggle: DockToggle, bar: { style: { transform: string } }, blocked: () => void): void {
  function show() {
    var playing = !audio.paused && !audio.ended;
    toggle.setAttribute("aria-label", playing ? "Pause" : "Play");
    var icon = toggle.firstElementChild;
    if (icon) icon.textContent = playing ? "\u{275A}\u{275A}" : "\u{25B6}\u{FE0E}";
  }
  function progress() {
    var d = audio.duration;
    var f = d > 0 && isFinite(d) ? Math.min(1, audio.currentTime / d) : 0;
    bar.style.transform = "scaleX(" + f + ")";
  }
  audio.addEventListener("play", show);
  audio.addEventListener("pause", show);
  audio.addEventListener("ended", function () { show(); progress(); });
  audio.addEventListener("timeupdate", progress);
  audio.addEventListener("emptied", progress);
  toggle.addEventListener("click", function () {
    if (audio.paused || audio.ended) {
      var p;
      try { p = audio.play(); } catch (e) { p = Promise.reject(e); }
      if (p) p.catch(function (e) { if (e && e.name === "NotAllowedError") blocked(); });
    } else audio.pause();
  });
}

/**
 * Marks the row of the voice now playing, names it in the dock (the voice, then its model, which a narrow screen
 * leaves out so the name is never cut), and enables the dock's button.
 */
export function markPlaying(root: ParentNode, voice: string, name: string, model: string): void {
  var old = root.querySelectorAll(".v-row.is-playing");
  for (var i = 0; i < old.length; i += 1) {
    old[i]!.classList.remove("is-playing");
    old[i]!.removeAttribute("aria-current");
  }
  var rows = root.querySelectorAll(".v-row");
  for (var j = 0; j < rows.length; j += 1) {
    if (rows[j]!.getAttribute("data-voice") === voice) {
      rows[j]!.classList.add("is-playing");
      rows[j]!.setAttribute("aria-current", "true");
    }
  }
  var who = root.querySelector("#dock-voice");
  if (who) who.textContent = name;
  var what = root.querySelector("#dock-model");
  if (what) what.textContent = model ? ", " + model : "";
  var toggle = root.querySelector("#dock-toggle") as HTMLButtonElement | null;
  if (toggle) toggle.disabled = false;
}
