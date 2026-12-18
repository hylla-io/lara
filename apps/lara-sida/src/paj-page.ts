/**
 * Browser entry of the animation page: paj's player with every demo scene, its narrator, and a
 * small theme picker. Sound comes from paj's narrator chain (prepared audio, else silent captions
 * with a visible note; never the browser's speech); the player starts it only inside its own Play button's click, and its
 * Sound button turns it off and on. The picker follows the colour scheme until a theme is chosen.
 */
import { type MountedPlayer, mountPlayer } from "@hylla-io/paj";
import { demoScenes } from "@hylla-io/paj/demo";
import { must } from "./dom.ts";
import { singleFrameScheduler } from "./frames.ts";
import { pageNarrator, parseThemeChoice, THEME_CHOICES, THEME_KEY, THEME_NAMES, type ThemeChoice, themeOptions } from "./paj-choice.ts";

const host = must<HTMLElement>("#player");
const picker = must<HTMLSelectElement>("#paj-theme");

const scheduler = singleFrameScheduler({
  request: (cb) => globalThis.requestAnimationFrame(cb),
  cancel: (id) => globalThis.cancelAnimationFrame(id),
});
// One narrator for the page's life: iPadOS lets an audio element a tap once started play again,
// and refuses a fresh one, so a theme change must not make a new one.
const narrator = pageNarrator({});

function stored(): ThemeChoice {
  try {
    return parseThemeChoice(localStorage.getItem(THEME_KEY));
  } catch {
    return "system";
  }
}

let mounted: MountedPlayer | null = null;

function mount(choice: ThemeChoice): void {
  const before = mounted?.player.view();
  mounted?.destroy();
  // "system" makes the player follow prefers-reduced-motion, and its changes, in code.
  mounted = mountPlayer(host, {
    scenes: demoScenes,
    narrator,
    ...themeOptions(choice),
    reducedMotion: "system",
    label: "Demo scenes",
    scheduler,
    ...(before ? { muted: before.muted } : {}),
  });
  if (before) mounted.player.goTo(before.sceneIndex);
}

for (const c of THEME_CHOICES) {
  const o = document.createElement("option");
  o.value = c;
  o.textContent = THEME_NAMES[c];
  picker.append(o);
}
picker.value = stored();
picker.addEventListener("change", () => {
  const choice = parseThemeChoice(picker.value);
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    // The choice lasts until the page closes.
  }
  mount(choice);
});
mount(stored());
