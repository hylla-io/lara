# The app shell: how a page mounts it

Every Lära page mounts `src/shell.ts` once. The shell owns the ≡ button, its sync dot, and the one
panel the button opens (search, a "View" slot, a tools slot, the places). A page owns only its content.
`site/settings.html` with `src/settings-page.ts` is the worked example; copy it.

## The places

| Place | id | Address | In the menu |
| --- | --- | --- | --- |
| Notebook | `notebook` | `/` (`/?page=<id>`, `&region=<id>`) | yes |
| Course | `course` | `/course.html` (`#/track/<id>`, `#/concept/<id>`, `#/problem/<id>`, `#/game/<id>`, `#/map`; `/map.html` leads here) | yes |
| Tutor | `tutor` | `/tutor.html` (`#concept=<id>` or `#problem=<id>`: what to ask about) | yes |
| My hand | `hand` | `/hand.html` | yes |
| Explainers | `explainers` | `/paj.html` | yes |
| Settings | `settings` | `/settings.html` | yes |

`PLACES` in shell.ts is the list. A place without a page is left out of the menu, never linked to
nothing: the change that adds `site/tutor.html` sets its `built: true`. A new address for a place is
changed there and nowhere else.

## The page

```html
<head>
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="color-scheme" content="light dark">
  <link rel="stylesheet" href="/lara.css">
  <script src="/assets/theme-boot.js"></script>              <!-- blocking: no light flash -->
  <script type="module" src="/assets/<name>-page.js"></script>
</head>
<body>
<a class="skip" href="#main">Skip to the page</a>
<div class="app" id="app">
  <div class="view" id="main" tabindex="-1"><main class="page">…</main></div>   <!-- a reading page -->
  <!-- or, on a canvas: <main class="canvas" id="main" …>…</main> -->
</div>
</body>
```

Add `src/<name>-page.ts` to `siteLayout.entrypoints` in `src/index.ts`; it is served as
`/assets/<name>-page.js`. `lara.css` is the one stylesheet: use its classes (design/COMPONENTS.md);
add a rule to it only when a real page needs one. No inline script, no inline `style=` in HTML.

## The script

```ts
import { mountShell } from "./shell.ts";

// A reading page: a thin bar with ≡ and the trail. The last step is this page and has no href.
const shell = mountShell({ place: "course", trail: [{ label: "Course", href: "/course.html" }, { label: "Sets" }] });

// A canvas page: no bar; ≡ floats, is dragged (or moved with the arrow keys) to any corner, remembered.
const shell = mountShell({ place: "notebook", canvas: true });
```

With no `trail` the trail is the place's name. The shell puts the bar (or the floating button), the
scrim and the panel into `#app` and adds `app` and the place's colour class to it. Mount once.

| Call | What it does |
| --- | --- |
| `shell.sync("saved" \| "saving" \| "offline", words?)` | Shows the dot and says the state in words, in the panel and in the button's name. Default words: "All saved", "Saving", "Offline: kept on this device". |
| `shell.sync(null)` | No dot: for a page with nothing to save. |
| `shell.views({ items: [{ id, label }], current, pick })` | Rule 4: the views of the page's one content, as a segmented choice under "View". `pick(id)` redraws the content; the shell marks the choice. Fewer than two items, or `null`, shows nothing. |
| `shell.top(nodes)` | The page's own head, at the top of the panel above the saved line and search (the notebook: the page's name, which renames it). `[]` takes it away. |
| `shell.tools(nodes, heading = "Tools")` | The page's own controls, under its heading. `[]` takes the section away. Each control must do real work. |
| `shell.trail(steps)` | Draws the trail again, for a page that moves between levels without loading (the course). |
| `shell.open()`, `shell.close()`, `shell.isOpen` | Rarely needed. |
| `shell.button`, `shell.panel` | The elements, for tests. |

The panel closes by Escape, by a press outside it, by ≡ again, and when Tab leaves it; focus goes to the
current place on open and back to ≡ on close. Search in the panel looks for words in the notebook
(`GET /api/search?mode=words`, free) and links each hit to `/?page=<id>&region=<id>`.

## Light and dark

The system's, unless the person chose in Settings: `localStorage["lara-theme"]` is `light` or `dark`
(absent: system), shown as `data-theme` on `<html>`. `theme-boot.js` applies it before the first paint;
`setTheme()` and `themeChoice()` from shell.ts change and read it. Canvas code that needs a colour reads
the computed style again when `data-theme` or the system scheme changes.

## Tests

Pure parts: `src/shell.test.ts`. In the browser: `tests/browser/src/shell.ts` (the canvas mode runs on
`shell-fixture.ts`, served through a route). A page that mounts the shell adds its own steps and
presses every control it puts in the panel.
