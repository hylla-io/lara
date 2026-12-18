# lara-browser-tests

A headless WebKit suite for the notebook page (`/`) and the animation demo (`/paj.html`).
It is not part of `bun test`; run it on purpose:

```sh
cd tests/browser
bun run browser                     # screenshots go to a new temporary folder
bun run browser --shots /some/dir   # or to a folder you name
```

First time only: `bunx playwright install webkit`.

What it does:

- starts `apps/lara-server` on a free 127.0.0.1 port with a temporary data folder, without
  the reader key or the math secret in its environment, and stops it by its process id;
- fails on any console error, page error, failed request or error status;
- draws pen strokes with pressure as synthesised Pointer Events (built in the page, no CDP),
  checks the SVG and `GET /api/strokes`, reloads, uses undo, redo, the eraser, the lasso and
  a move, makes and renames a page, presses "Read page" with no reader, opens the "what the
  page receives" panel;
- plays the demo, checks frames change and that every demo scene renders;
- tabs through every control (Option-Tab, as Safari reaches links) and checks each has a name;
- runs at iPad and phone sizes, light and dark, and once with reduced motion, saving
  screenshots for a person to look at.

On the developer's Mac this is a heavy run: send it the way the `heavy-runs` skill says.
