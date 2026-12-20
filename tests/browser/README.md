# lara-browser-tests

A headless WebKit suite for the notebook page (`/`), the animation demo (`/paj.html`), "My hand"
(`/hand.html`), the course (`/course.html`, which `/map.html` now leads to) and the tutor (`/tutor.html`).
It is not part of `bun test`; run it on purpose:

```sh
cd tests/browser
bun run browser                          # the whole suite, in parallel workers; no screenshots
bun run browser --shots /some/dir        # the same, and the screenshots kept in that folder
bun src/run.ts --only library,brand      # some units (a unit's name, or a step file for all its units)
bun src/run.ts --shard 2/3               # the second of three parts, balanced by timings.json
bun src/run.ts --workers 1               # one worker at a time (each unit still on its own server)
bun src/run.ts --serial                  # the old way: one process, one server shared by every unit
bun src/run.ts --timings                 # update timings.json with each unit's time
bun src/run.ts --timings /tmp/t.json     # each unit's and each step's time, into a file of your own
bun src/run.ts --profile                 # each unit's time in fixed waits, network-idle waits, loads, screenshots
bun src/library.ts                       # a step file with its own main still runs alone
```

First time only: `bunx playwright install webkit`.

How it runs:

- The suite is a list of units, `UNITS` in `src/run.ts`: a step file, or an independent part of one
  (`notebook-feel:perf`, `tutorials:help`). A new step file is one line there.
- `run.ts` is the parent. It starts up to `--workers` worker processes at once (default
  min(6, cores / 2)), longest unit first by `timings.json`, and gives each the next unit as one ends.
  Each worker is its own `bun` process with its own WebKit, its own lara-server (on a port the OS
  gives, never a fixed one), and its own temporary folder; it stops when the parent goes, and its
  servers stop with it (`--exit-when-stdin-closes`).
- No unit sees what another left: each starts from a fresh server. The steps that do build on each
  other (the notebook's p1, its handles and its portal, used by the keyboard, the dark and phone
  looks, and reduced motion) are one unit, `core-steps:notebook`, and run in order inside it.
- The parent prints every worker's lines with the unit's name in front, then a table of each unit's
  time, then the failures, and last the one line `X passed, Y failed`.
- At the end of every step the harness waits (up to 5 s) for each open page to say it is quiet: the
  sync dot not "saving" (`#app[data-sync]`), and the Library not drawing previews
  (`html[data-library-drawing]`). A step that leaves mid-save would otherwise hand the next one a
  "request … cancelled". A page still busy after 5 s gets a `note` line, not a failure.
- `livecheck` and `explain-scenes` need the repository's `data/explainers`; without it each fails
  with one step that says so.

On the developer's Mac the suite is a heavy run (one slot): send it the way the `heavy-runs` skill says.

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
- on `/hand.html` (`src/hand.ts`, `src/hand-pages.ts`; `bun src/hand.ts` runs them alone), opens
  the full-screen walk, writes each word with synthesised Pencil events on its lines, presses Next,
  sees a palm on Next while the Pencil is down do nothing, turns the page by its handle and by two
  fingers and finds the writing stored upright, stops early with ✕ and sees the hand built from it;
  then, at iPad and phone sizes in light and dark, the all-caps switch, a letter's sliders, Undo and
  rub out and redraw, the agent box with a fixed reply (and its no-model words), Try it and Pen and tip;
- on `/course.html` (its own server; `src/course.ts`), sees one calm sentence for an empty course,
  then fills the course folder with lara-server's fixture and presses every control: the next thing,
  the Read and Map views of today, a track and a concept (a node's gist card, Close, Escape, More),
  One line, Short and Deep, a grade that saves, a problem's answers and hints, each game, and
  `/map.html` leading to the map; on `/tutor.html`, the tutor off with its reason, and on (from a
  route, no model) with a pointer that opens the concept and a bigger hint; "check my steps" is
  asked only when `/api/config` says the math service is ready, which it is not here;
- tabs through every control (Option-Tab, as Safari reaches links) and checks each has a name;
- runs at iPad and phone sizes, light and dark, and once with reduced motion, saving
  screenshots (with `--shots`) for a person to look at.
