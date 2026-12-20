/**
 * How a project looks wherever it shows: its icon in its colour (names, so lara.css picks a shade that
 * meets contrast in each theme), and the quiet chip an explainer or a tutor talk shows its project
 * with. Each icon is decorative; the control or line it sits in carries the name.
 */
import type { Icon, Project } from "parm";

type Shape = readonly [tag: "path" | "rect" | "circle", attrs: Readonly<Record<string, string>>];

/** The fixed icons (pärm's ICONS), drawn on a 24 grid as the notebook's icons are. "folder" is a project with none. */
export const PROJECT_ICONS: Readonly<Record<Icon | "folder", readonly Shape[]>> = {
  folder: [["path", { d: "M3.5 7.5A1.5 1.5 0 0 1 5 6h4.2l2 2H19a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z" }]],
  book: [["path", { d: "M5 5.5A1.5 1.5 0 0 1 6.5 4H19v14H6.5A1.5 1.5 0 0 0 5 19.5z" }], ["path", { d: "M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3" }]],
  calculator: [["rect", { x: "5", y: "3", width: "14", height: "18", rx: "2" }], ["path", { d: "M8 7h8M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01" }]],
  flask: [["path", { d: "M9.5 3.5h5M10 3.5v6L4.8 18.2A1.5 1.5 0 0 0 6.1 20.5h11.8a1.5 1.5 0 0 0 1.3-2.3L14 9.5v-6" }], ["path", { d: "M7.5 15h9" }]],
  globe: [["circle", { cx: "12", cy: "12", r: "8.5" }], ["path", { d: "M3.5 12h17M12 3.5c2.5 2.5 3.5 5.3 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.3-3.5-8.5s1-6 3.5-8.5z" }]],
  music: [["path", { d: "M9 17.5V5.5l10-2v12" }], ["circle", { cx: "6.5", cy: "17.5", r: "2.5" }], ["circle", { cx: "16.5", cy: "15.5", r: "2.5" }]],
  heart: [["path", { d: "M12 20s-7.5-4.5-7.5-10A4.2 4.2 0 0 1 12 7.4 4.2 4.2 0 0 1 19.5 10c0 5.5-7.5 10-7.5 10z" }]],
  home: [["path", { d: "M4 11.5L12 4.5l8 7" }], ["path", { d: "M6 10v9.5h4.5v-5h3v5H18V10" }]],
  briefcase: [["rect", { x: "3.5", y: "7", width: "17", height: "12.5", rx: "1.5" }], ["path", { d: "M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3.5 12.5h17" }]],
  pencil: [["path", { d: "M5 19l1-4L16 5l3 3L9 18z" }], ["path", { d: "M14 7l3 3" }]],
  star: [["path", { d: "M12 4l2.4 5 5.4.7-4 3.8 1 5.4L12 16.3 7.2 18.9l1-5.4-4-3.8 5.4-.7z" }]],
  leaf: [["path", { d: "M5 19c0-8 5-13 14-14-.5 9-5.5 14-13 14" }], ["path", { d: "M5 19l7-7" }]],
  code: [["path", { d: "M8.5 8l-4 4 4 4M15.5 8l4 4-4 4M13.5 5.5l-3 13" }]],
};

const SVG = "http://www.w3.org/2000/svg";

/** A project's icon, coloured by its colour (data-colour; lara.css .proj-i). */
export function projectIcon(p: Pick<Project, "icon" | "colour">, small = false): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", "i proj-i" + (small ? " sm" : ""));
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  if (p.colour !== undefined) svg.setAttribute("data-colour", p.colour);
  for (const [tag, attrs] of PROJECT_ICONS[p.icon ?? "folder"]) {
    const shape = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) shape.setAttribute(k, v);
    svg.append(shape);
  }
  return svg;
}

/** The quiet chip an explainer or tutor talk made from a page shows its project with: words, not a control. */
export function projectTag(p: Pick<Project, "icon" | "colour" | "name">): HTMLElement {
  const tag = document.createElement("span");
  tag.className = "proj-tag";
  const said = document.createElement("span");
  said.className = "proj-vh";
  said.textContent = "Project: ";
  tag.append(projectIcon(p, true), said, document.createTextNode(p.name));
  return tag;
}
