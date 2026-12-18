# lara-browser-tests

A headless WebKit suite for the notebook page (`/`), the animation demo (`/paj.html`), "My hand"
(`/hand.html`) and the map (`/map.html`).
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
- on the notebook, an endless canvas: sees that zen shows nothing but the canvas and the menu
  button; draws pen strokes with pressure as synthesised Pointer Events on the canvas (built in
  the page, no CDP), checks the canvas's label and `GET /api/strokes`, uses undo and redo,
  reloads; pans with the arrows, zooms with plus and minus, fits all with 0; opens the menu
  button with Enter, closes it with Escape, drags it to the bottom left and sees the server keep
  the corner; makes a section round the strokes and keeps it as an image (no model is called);
  makes a portal with two taps, follows its arrow and comes back; draws a straight line held
  still and sees a clean line stored, with Undo giving back the ink as written, and a letter
  written slowly with a pause at its foot stored as written; erases and undoes; makes and renames
  a page;
- plays the demo, checks frames change and that every demo scene renders, sees the sound switch,
  and changes the theme with the picker;
- on `/hand.html`, writes three samples of one letter as synthesised pen events in the trainer's
  writing box, sees the fitted ideal and twelve variations, moves the per-letter variation slider
  and sees them redrawn, and sees the hand saved to the server;
- on `/map.html`, sees the plain explanation of an empty graph, PUTs a small fixture graph
  through the API, sees its nodes, the list alternative, a concept's view and a grade that saves;
  "check my steps" is asked only when `/api/config` says the math service is ready, which it is
  not here, since the math secret is left out;
- tabs through every control (Option-Tab, as Safari reaches links) and checks each has a name;
- runs at iPad and phone sizes, light and dark, and once with reduced motion, saving
  screenshots for a person to look at.

On the developer's Mac this is a heavy run: send it the way the `heavy-runs` skill says.
