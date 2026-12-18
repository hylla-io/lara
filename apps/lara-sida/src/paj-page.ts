/** Browser entry of the paj demo page: paj's player with every demo scene. */
import { manim, mountPlayer, paper } from "@hylla-io/paj";
import { demoScenes } from "@hylla-io/paj/demo";
import { singleFrameScheduler } from "./frames.ts";

const host = document.querySelector<HTMLElement>("#player");
if (!host) throw new Error("lara-sida: the page has no #player");

const dark = globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
const scheduler = singleFrameScheduler({
  request: (cb) => globalThis.requestAnimationFrame(cb),
  cancel: (id) => globalThis.cancelAnimationFrame(id),
});
// "system" makes the player follow prefers-reduced-motion, and its changes, in code.
mountPlayer(host, { scenes: demoScenes, palette: dark ? manim : paper, reducedMotion: "system", label: "Demo scenes", scheduler });
