# Lära

A study applet, "Lära", and the libraries it is built from. The page runs on an iPad; a small
bun server on the Mac serves it.

## Layout

- `packages/linje`: pen strokes: the data form, geometry, seeded smooth noise, pen and pencil
  width, Pencil capture.
- `packages/paj`: animation scenes as a pure function of time. (The published name is not yet
  decided; the package stays private as `paj`.)
- `packages/kvot`: LaTeX to a math tree. Placeholder.
- `packages/handstil`: handwriting drawn by code. Placeholder.
- `apps/lara-sida`: the page for the iPad. Placeholder.
- `apps/lara-server`: the bun server on the Mac. Placeholder.

Each package exposes its public surface only through `src/index.ts`.

## Use

Needs [bun](https://bun.sh) 1.4 or later.

```sh
bun install    # install dev dependencies
bun test       # run every test
bun run check  # type check (tsc --noEmit)
bun run dev    # start the page server (a placeholder for now)
```

## Licence

No licence has been chosen yet. Until one is, all rights are reserved.
