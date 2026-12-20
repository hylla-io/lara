/**
 * The notebook's icons: the design's sprite (site/design), drawn as DOM so the page needs no
 * inline SVG in its HTML. Each is decorative; the control it sits in carries the name.
 */
type Shape = readonly [tag: "path" | "rect" | "circle", attrs: Readonly<Record<string, string>>];

const ICONS: Readonly<Record<string, readonly Shape[]>> = {
  // The pen's tips (tip-icons.ts names them): a nib with its slit and breather hole; a pencil lying as it is held, its
  // band, cut wood and dark lead; a fineliner upright, its cap's clip and the thin tube of its tip.
  "pen": [["path",{"d":"M12 21.5 7 12.5 9.5 5h5l2.5 7.5z"}],["path",{"d":"M12 21.5V13"}],["circle",{"cx":"12","cy":"11","r":"1.3"}],["path",{"d":"M9.5 5V2.5h5V5"}]],
  "pencil": [["path",{"d":"M15.5 3.5 20.5 8.5 9 20 4 15z"}],["path",{"d":"M13.5 5.5l5 5"}],["path",{"d":"M4 15 2.8 21.2 9 20"}],["path",{"d":"M2.8 21.2l.6-2.6 2 2z","fill":"currentColor"}]],
  "fineliner": [["path",{"d":"M8.5 2.5h7v12h-7z"}],["path",{"d":"M8.5 14.5 10 18h4l1.5-3.5"}],["path",{"d":"M12 18v3.5"}],["path",{"d":"M14 2.5v7.5"}]],
  "grip": [["circle",{"cx":"9","cy":"7","r":"1.2"}],["circle",{"cx":"15","cy":"7","r":"1.2"}],["circle",{"cx":"9","cy":"12","r":"1.2"}],["circle",{"cx":"15","cy":"12","r":"1.2"}],["circle",{"cx":"9","cy":"17","r":"1.2"}],["circle",{"cx":"15","cy":"17","r":"1.2"}]],
  "type": [["rect",{"x":"3.5","y":"5","width":"17","height":"14","rx":"2","stroke-dasharray":"3 2.5"}],["path",{"d":"M9 9.5h6M12 9.5v6"}]],
  "guides": [["rect",{"x":"3.5","y":"4.5","width":"17","height":"15","rx":"2"}],["path",{"d":"M3.5 9.5h17M3.5 14.5h17","stroke-dasharray":"2 2"}]],
  "trash": [["path",{"d":"M5 7h14M10 7V5h4v2M7 7l1 12.5h8L17 7"}]],
  "eraser": [["path",{"d":"M8 20h12"}],["path",{"d":"M4.5 15.5l9-9a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L11 19H8z"}],["path",{"d":"M9 11l5 5"}]],
  "lasso": [["path",{"d":"M12 5c4.4 0 8 2 8 4.6S16.4 14 12 14 4 12.3 4 9.6 7.6 5 12 5z","stroke-dasharray":"3 3"}],["path",{"d":"M8 13.5c-1 1.6-.6 3.6 1.4 4.3 1.6.6 2-1 .6-1.8"}]],
  "undo": [["path",{"d":"M9 14L4 9l5-5"}],["path",{"d":"M4 9h10a6 6 0 0 1 0 12h-3"}]],
  "redo": [["path",{"d":"M15 14l5-5-5-5"}],["path",{"d":"M20 9H10a6 6 0 0 0 0 12h3"}]],
  "text": [["path",{"d":"M5 6V4.5h14V6M12 4.5v15M9 19.5h6"}]],
  "portal": [["path",{"d":"M14 4h6v6"}],["path",{"d":"M20 4l-9 9"}],["path",{"d":"M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"}]],
  "pages": [["rect",{"x":"7","y":"7","width":"12","height":"14","rx":"1.5"}],["path",{"d":"M5 17V4.5A1.5 1.5 0 0 1 6.5 3H15"}]],
  "close": [["path",{"d":"M6 6l12 12M18 6L6 18"}]],
  "check": [["path",{"d":"M5 12.5l4.5 4.5L19 7.5"}]],
  "x": [["path",{"d":"M7 7l10 10M17 7L7 17"}]],
  "q": [["circle",{"cx":"12","cy":"12","r":"9"}],["path",{"d":"M9.5 9.5a2.6 2.6 0 1 1 3.6 2.4c-.7.3-1.1.9-1.1 1.6v.5"}],["path",{"d":"M12 17.2v.1"}]],
  "right": [["path",{"d":"M9 5l7 7-7 7"}]],
  "left": [["path",{"d":"M15 5l-7 7 7 7"}]],
  "section": [["rect",{"x":"4","y":"5","width":"16","height":"14","rx":"2","stroke-dasharray":"3 3"}]],
  "plus": [["path",{"d":"M12 5v14M5 12h14"}]],
  "paper": [["rect",{"x":"5","y":"3","width":"14","height":"18","rx":"1.5"}],["path",{"d":"M8 8h8M8 12h8M8 16h5"}]],
  "ask": [["path",{"d":"M5 5.5A1.5 1.5 0 0 1 6.5 4h11A1.5 1.5 0 0 1 19 5.5v9a1.5 1.5 0 0 1-1.5 1.5H11l-4 3.5V16H6.5A1.5 1.5 0 0 1 5 14.5z"}],["path",{"d":"M10.2 8.4a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.3"}],["path",{"d":"M12 13.4v.1"}]],
  "more": [["circle",{"cx":"6","cy":"12","r":"1.3"}],["circle",{"cx":"12","cy":"12","r":"1.3"}],["circle",{"cx":"18","cy":"12","r":"1.3"}]],
  "search": [["circle",{"cx":"11","cy":"11","r":"6.5"}],["path",{"d":"M20 20l-4.2-4.2"}]],
  // The section card's list: edit (a pencil over a line), explain (a bulb), convert again (two turning arrows), keep (a pin).
  "edit": [["path",{"d":"M4 20h16"}],["path",{"d":"M14.5 4.5l3 3L9 16H6v-3z"}]],
  "explain": [["path",{"d":"M9 18h6M10 21h4"}],["path",{"d":"M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z"}]],
  "again": [["path",{"d":"M20 11a8 8 0 0 0-14.3-4.9L4 8"}],["path",{"d":"M4 4v4h4"}],["path",{"d":"M4 13a8 8 0 0 0 14.3 4.9L20 16"}],["path",{"d":"M20 20v-4h-4"}]],
  "keep": [["path",{"d":"M7 3.5h10v17l-5-4-5 4z"}]],
  "agent": [["path",{"d":"M11 3.5l1.6 4.4 4.4 1.6-4.4 1.6L11 15.5l-1.6-4.4L5 9.5l4.4-1.6z"}],["path",{"d":"M17.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"}]],
};

export type IconName = "pen" | "pencil" | "fineliner" | "grip" | "type" | "guides" | "trash" | "eraser" | "lasso" | "undo" | "redo" | "text" | "portal" | "pages" | "close" | "check" | "x" | "q" | "right" | "left" | "section" | "plus" | "paper" | "ask" | "more" | "search" | "agent" | "edit" | "explain" | "again" | "keep";

export const ICON_NAMES = Object.keys(ICONS) as readonly IconName[];

const SVG = "http://www.w3.org/2000/svg";

export function canvasIcon(name: IconName, small = false): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("class", small ? "i sm" : "i");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  for (const [tag, attrs] of ICONS[name] ?? []) {
    const shape = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) shape.setAttribute(k, v);
    svg.append(shape);
  }
  return svg;
}

/** For tests: the shapes of an icon. */
export const iconShapes = (name: IconName): readonly Shape[] => ICONS[name] ?? [];
