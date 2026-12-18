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

## Use

```sh
bun install
bun test
bun apps/lara-server/src/index.ts up     # the server and the math service, on this machine only
```

Keys for model services are read from the environment when a call is made. They are never written
to a file. The server sends nothing anywhere unless you configure a model.

## Roadmap

Not built yet:

- **Printing.** The canvas is endless. An agent will work with you to lay parts of it out on A4,
  Letter or another paper size for printing.
- **Text, ink and explainer blocks together** on the canvas.
- **Offline use on a tablet or phone**, with sync when back in reach.
- **Running inside Hylla** as an applet.

## Licence

No licence has been chosen yet. Until one is, all rights are reserved.
