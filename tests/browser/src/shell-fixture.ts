/**
 * The shell on a canvas, for the browser suite (shell.ts there serves it through a route): a
 * floating button, a View slot with three views, one tool, and buttons that drive the sync dot.
 */
import { mountShell } from "../../../apps/lara-sida/src/shell.ts";

const out = document.getElementById("out")!;
const shell = mountShell({ place: "notebook", canvas: true });
shell.views({
  items: [
    { id: "ink", label: "Ink" },
    { id: "typed", label: "Typed" },
    { id: "both", label: "Both" },
  ],
  current: "ink",
  pick: (id) => {
    out.textContent = "view " + id;
  },
});
const pen = document.createElement("button");
pen.type = "button";
pen.className = "btn";
pen.textContent = "Pen";
pen.addEventListener("click", () => {
  out.textContent = "tool pen";
});
shell.tools([pen], "Write with");
for (const s of ["saved", "saving", "offline"] as const) document.getElementById("sync-" + s)!.addEventListener("click", () => shell.sync(s));
