/**
 * The pieces of a project's options that the notebook's menu (projects-menu.ts) and the Library
 * (library-page.ts) both show: the colour swatches, the icon choices, and what a refused write says.
 * One place, so the two never differ.
 */
import { COLOURS, type Colour, type Icon, ICONS, type Project } from "parm";
import type { Answer } from "./dom.ts";
import { COLOUR_WORDS, ICON_WORDS } from "./projects-data.ts";
import { projectIcon } from "./projects-view.ts";

const FAILED = "That did not work. Try again.";

function button(cls: string, attrs: Readonly<Record<string, string>>, child: Node): HTMLButtonElement {
  const b = document.createElement("button");
  b.className = cls;
  b.type = "button";
  for (const [k, v] of Object.entries(attrs)) b.setAttribute(k, v);
  b.append(child);
  return b;
}

/** The colour swatches of a project, the one it has pressed; pick is called with the colour (null: none). */
export function colourPicker(p: Pick<Project, "name" | "colour">, pick: (c: Colour | null) => void): HTMLElement {
  const group = document.createElement("div");
  group.className = "proj-swatches";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Colour of " + p.name);
  for (const c of [null, ...COLOURS]) {
    const swatch = document.createElement("i");
    if (c !== null) swatch.className = "proj-i";
    swatch.setAttribute("data-colour", c ?? "none");
    const b = button("proj-sw", { "aria-pressed": String((p.colour ?? null) === c), "aria-label": c === null ? "No colour" : COLOUR_WORDS[c], "data-colour-pick": c ?? "none" }, swatch);
    b.addEventListener("click", () => pick(c));
    group.append(b);
  }
  return group;
}

/** The icons a project can have, in its colour, the one it has pressed; pick is called with the icon (null: none). */
export function iconPicker(p: Pick<Project, "name" | "colour" | "icon">, pick: (i: Icon | null) => void): HTMLElement {
  const group = document.createElement("div");
  group.className = "proj-icons";
  group.setAttribute("role", "group");
  group.setAttribute("aria-label", "Icon of " + p.name);
  for (const icon of [null, ...ICONS]) {
    const b = button("proj-ic", { "aria-pressed": String((p.icon ?? null) === icon), "aria-label": icon === null ? "No icon" : ICON_WORDS[icon], "data-icon-pick": icon ?? "none" }, projectIcon({ ...(icon === null ? {} : { icon }), ...(p.colour === undefined ? {} : { colour: p.colour }) }));
    b.addEventListener("click", () => pick(icon));
    group.append(b);
  }
  return group;
}

/** What a project write that was not taken says: the Mac away, a server without projects, the server's own reason, or try again. */
export function projectWriteFailure(answer: Answer): string {
  const message = typeof (answer.body as { message?: unknown } | null)?.message === "string" ? (answer.body as { message: string }).message : null;
  return answer.status === null ? "Lära on your Mac is not answering. Try again when it is back." : answer.status === 404 ? "Lära on your Mac cannot keep projects yet." : answer.status === 409 && message !== null ? message : FAILED;
}
