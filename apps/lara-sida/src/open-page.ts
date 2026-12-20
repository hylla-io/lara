/**
 * What the site's root opens: the Library (library-page.ts) unless the address names a page, and then
 * the notebook at that page (ink-page.ts), as every old "/?page=<id>" link did. An address naming no
 * page (an empty or broken ?page=) is the Library's too. index.html is the one entry the applet's
 * manifest allows, so the choice is made here, before either page's script runs.
 */
import { isPageId } from "./wire.ts";

const asked = new URLSearchParams(location.search).get("page");
const notebook = asked !== null && isPageId(asked);
const script = document.createElement("script");
script.type = "module";
script.src = notebook ? "/assets/ink-page.js" : "/assets/library-page.js";
document.head.append(script);
