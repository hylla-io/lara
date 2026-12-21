# Lära

Lära (Swedish for "teach") is a study applet: an endless canvas you write on with a pencil, agents
that turn marked parts of your writing into text, LaTeX, Lean, graphs or images, a concept graph
with lessons and problems, and animated explanations. This repository holds the applet and the
libraries it is built from. Everything is TypeScript on [bun](https://bun.sh), except one small
Python service for mathematics.

It is early work. Interfaces change without notice.

## Layout

Libraries (`packages/`), each usable on its own:

- `linje`: pen strokes as data: capture from a stylus, geometry, widths, shape clean-up on a long hold.
- `handstil`: handwriting drawn by code from a trained hand, with natural variation; a hand can be
  exported as one script with no imports.
- `blicka`: reading handwriting into text and LaTeX through a multimodal model, with doubt marks.
- `kvot`: LaTeX to a math tree, layout, speech and MathML.
- `paj`: animation scenes as a pure function of time, with themes and narration.
- `karta`: the concept graph: lessons, placement, merging, and search by words or by meaning.
- `uttag`: one replaceable connection to language and embedding models, with spending limits.

The applet (`apps/`):

- `lara-server`: the server on your own machine. `lara-sida`: the page. `lara-delat`: what the
  two share. `lara-yta`: the endless canvas. `lara-bok`: books into a concept graph.
  `lara-rost`: voices for narration.

Also: `services/fundera` (Python: SymPy and Lean with mathlib, sandboxed), `experiments/`,
and `tests/browser` (a headless WebKit suite).

Brand: `apps/lara-sida/site/brand/` holds the icon (`icon.svg`, the module grid), `icon-square.svg`
(full bleed), `wordmark.svg` and the PNGs made from them; re-render the PNGs with
`bun scripts/brand-icons.ts` (headless WebKit from `tests/browser`).

## Run it

```sh
bun install
bun run up
```

This starts the notebook server (with the math service) and the voice server, and prints the
addresses to open. Ctrl-C stops both. If one of them stops, the other is stopped too.

With no settings file it runs on this Mac only (127.0.0.1), on ports 8790 and 8791, with data in
`data/`. To change that, copy `lara.example.json` to `lara.local.json` and edit it. Git ignores
`lara.local.json`. In it you set the host name, the ports, the data folder, the reader's model and
providers, the daily caps, the tutor, and whether the math service runs. Tests only: `test.tmp` is a folder for test temp folders
(for example `/Volumes/Scratch/lara-test-tmp`); left out, they use the system temp folder.

Keys never go in that file; `bun run up` refuses a file with a field that looks like one. Set keys
in the shell that runs it, for example `export OPENROUTER_API_KEY=...`. The servers get them from
there. At start it says which features are off because a key is missing. It names the variable,
never its value.

To reach it from an iPad on your tailnet, set `host` in `lara.local.json` and run these two
lines once (with your own ports, if you changed them):

```sh
tailscale serve --bg --https=8790 http://127.0.0.1:8790
tailscale serve --bg --https=8791 http://127.0.0.1:8791
```

If a port is already taken, it says "Lära is already running on port N; nothing started".

To use Lära as an applet in the ro browser on an iPhone or iPad, open Lära's Settings on that device and press
"Add Lära to ro on this device", then "Open in ro"; ro asks before it adds Lära. On a Mac, a click on the link does
not open ro yet: press "Copy the link" and paste it in ro: Settings › Applets. Links made before ro was renamed
(`zephium-applet://`) still work.

To run the tests: `bun test`. The server sends nothing anywhere unless you configure a model.

## What leaves this computer

Your notes stay on your Mac. Some features send a part of them to a model or voice provider you set up, and what is
sent there leaves your control: the provider keeps it under its own terms. Nothing is sent until you use the feature.
Reading handwriting sends a picture of the part you marked to the reader (OpenRouter, only to the providers named in
`lara.local.json`, or Anthropic through the `claude` program). The tutor and "Explain this to me" send your question
and the text of the place you asked about (a concept, a problem's statement, a section's converted text) to the tutor's
model, the same way. Search by meaning sends the text of your notes, and a part kept as a picture, to the embedding
model through OpenRouter. A voice sends an explainer's captions to OpenAI, or to OpenRouter and from there only to
Together. With the Mac off, a tablet does the same through the connection you chose on it. Lära has no telemetry: it
sends nothing about how you use it, to us or anyone.

## Tutorials

Lära ships with short narrated videos of itself (≡ → Help). They are generated, never made by hand: each tutorial is
one script, `tutorials/<id>.ts`, whose steps hold their narration as text and drive the real pages in headless WebKit
on a fixture server with fake models (no model is called, nothing is paid). `bun run tutorials` plays every script,
records it (Playwright's video; with ffmpeg on the Mac, a small H.264 file), paces each step to its narration, and
writes per tutorial a video, a poster, a still for each step, the narration, captions (WebVTT) and a manifest into
`apps/lara-sida/site/help/media`. The Help page reads them from there; with none made it lists every tutorial as
text and says how to make them. The same scripts run in the browser suite on every change, without recording, so a
screen change that breaks a tutorial fails the suite.

- `bun run tutorials`: all of them, with silent narration (free). `--only <id>` for some.
- `bun run tutorials --cost`: how many characters the real narration would send, and its price, before any call.
- `bun run tutorials --voice openrouter:hexgrad/kokoro-82m:af_heart`: real narration from lara-rost, within its daily
  cap. Clips are cached by sentence in `tutorials/.cache`, so an unchanged sentence is never paid for again.
- `bun run tutorials --voice <id> --narrate-only`: only the narration (no browser, no media); this is the one step that
  needs `OPENROUTER_API_KEY`, and only when a sentence is new. A later `bun run tutorials --voice <id>` (the recording)
  needs no key once every sentence is cached; if one is missing it stops, says how many, and points back here.
- `bun run tutorials --text`: only the Help page's text (`apps/lara-sida/src/help-catalog.ts`).
- By default the media are not kept in git; `--commit` lets them in (the media folder's `.gitignore` says which).

The rule: **a pull request that changes a screen re-runs `bun run tutorials`.** `bun test` fails when the Help text
differs from the scripts, and, once media are made, when a tutorial's media were made from an older script
("tutorial 5 (The agent on the page) is out of date: run bun run tutorials").

## Roadmap

Not built yet:

- **Printing.** The canvas is endless. An agent will work with you to lay parts of it out on A4,
  Letter or another paper size for printing.
- **Text, ink and explainer blocks together** on the canvas.
- **Offline use on a tablet or phone**, with sync when back in reach.
- **Running inside Hylla** as an applet.

## Licence

Apache License, Version 2.0. See `LICENSE` and `NOTICE`. The licence covers the code in this repository; books, notes and course data are never part of it.

### Third-party content

- The repository holds no book text. Course data is built on your own computer from books you hold, and stays there.
- When you build from an OpenStax book, its text is under CC BY-NC-SA 4.0. Lära shows the credit the licence asks for
  wherever the text appears: one quiet line that opens to the title, authors, licence link, book link and what was
  changed. Other books are credited under the licence you record for each; an unknown one shows "Licence not recorded".
- To add the credit to a course built before Lära carried it, with no model call: `bun apps/lara-bok/src/cli.ts course credit --library <course folder>`.
- The test books under `apps/lara-bok/fixtures` were written for this repository and are dedicated to the public domain.
