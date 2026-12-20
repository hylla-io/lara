/**
 * The menu's one way to Help: a quiet row under the places. The shell appends it; on the Help page it is the current
 * place, so the menu opens with the focus on it.
 */
export const HELP_PAGE = "/help.html";

export function helpRow(path: string = location.pathname): HTMLElement {
  const a = document.createElement("a");
  a.className = "btn quiet menu-help-link";
  a.href = HELP_PAGE;
  a.textContent = "Help";
  if (path === HELP_PAGE) a.setAttribute("aria-current", "page");
  const p = document.createElement("p");
  p.className = "menu-help";
  p.append(a);
  return p;
}
