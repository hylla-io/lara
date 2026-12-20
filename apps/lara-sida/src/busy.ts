/**
 * The page's own work while any is out, said on the page as html[data-page-loading]: a read the page waits on, a save it
 * sends, a picture it keeps. A test waits for the mark to go before it leaves the page (tests/browser harness.ts settle),
 * so leaving never cancels one of them. Every request the page sends through transport.ts is marked so; any other
 * in-flight work a page must finish (a picture it keeps) may be wrapped in it too.
 */
let out = 0;
export function pageWork<T>(p: Promise<T>): Promise<T> {
  if (typeof document === "undefined") return p;
  out += 1;
  document.documentElement.toggleAttribute("data-page-loading", true);
  return p.finally(() => {
    out -= 1;
    document.documentElement.toggleAttribute("data-page-loading", out > 0);
  });
}
