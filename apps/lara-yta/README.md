# lara-yta

The endless canvas: a view with pan and zoom, strokes in tiles, undo and redo, sections that become
a PNG for an agent, portals between places, a whole-screen mode, and thinning that stores far less
than the pen reports. Pure data and functions, tested in `src/*.test.ts`. The page on top is
lara-sida's notebook (`apps/lara-sida/src/ink-page.ts`), served by lara-server; this package has
no page or server of its own.

## Run

    bun test apps/lara-yta
    bunx tsc --noEmit -p apps/lara-yta/tsconfig.json
    bun apps/lara-yta/src/measure.ts                 # the table below

## Modules

- `view.ts`: view state and limits, screen and canvas points, zoom about a point, finger pan and
  pinch over plain touch records, input routing (the Pencil draws, fingers move), inertia (none
  with reduced motion).
- `store.ts`, `board.ts`: strokes in a tile grid; add, erase, move, sections and portals as
  operations that invert; bounded undo and redo.
- `thin.ts`, `compact.ts`: thinning levels and the compact binary and delta-JSON forms.
- `sections.ts`, `retention.ts`: regions, the overlap rule (a stroke belongs when at least half
  its samples are inside), conversion states, `rasterise` through an injected 2D surface with a size
  cap; the three retention modes.
- `portals.ts`, `entries.ts`: portals, jumps, the back trail; sections and portals as checked
  entries.
- `chrome.ts`: zen and standard mode, the draggable menu button that snaps to a corner inside the
  safe area.

Hold to straighten is linje's (`linje/pen`'s capture core with its shape recogniser), not this
package's: it keeps the ink as written for undo, refuses the complexity of a letter, and reads its
sizes in screen points through the zoom.

## How much is kept

A synthetic page of 300 words at 230 samples a second (`synth.ts`, seed 7), every sample with
pressure, tilt, altitude and azimuth, and twist. "Greatest drawn difference" is, over every original
sample, the distance to the thinned line plus the change of half-width there, in canvas units; the
pen's base width is 2.2 and the pencil's 2.4. Gzip sizes are from `Bun.gzipSync`.

| tool | level | samples kept | binary B/stroke | binary page | binary page gzip | delta JSON page | delta JSON gzip | greatest drawn difference |
|---|---|---|---|---|---|---|---|---|
| pen | as written, linje JSON | 97819 | 11421 | 5264.4 KiB | 1440.5 KiB | | | 0 |
| pen | full | 97819 | 1958 | 902.6 KiB | 571.7 KiB | 2523.3 KiB | 695.3 KiB | 0.008 |
| pen | default | 24806 | 241 | 111.2 KiB | 66.8 KiB | 338.8 KiB | 84.1 KiB | 0.239 |
| pen | least | 18693 | 189 | 87.2 KiB | 41.0 KiB | 241.8 KiB | 50.5 KiB | 0.568 |
| pen | (page: 472 strokes) | | | | | | | |
| pencil | as written, linje JSON | 97819 | 11424 | 5265.8 KiB | 1440.5 KiB | | | 0 |
| pencil | full | 97819 | 1958 | 902.6 KiB | 571.7 KiB | 2524.7 KiB | 695.2 KiB | 0.008 |
| pencil | default | 24284 | 447 | 205.9 KiB | 86.9 KiB | 558.6 KiB | 109.6 KiB | 0.260 |
| pencil | least | 18190 | 343 | 158.1 KiB | 53.0 KiB | 410.1 KiB | 66.3 KiB | 0.561 |
| pencil | (page: 472 strokes) | | | | | | | |

The levels:

- **full**: every sample and channel, rounded to 0.01 units, 0.1 ms, 1/1000 pressure.
- **default**: Ramer-Douglas-Peucker at 0.06 x width (at least 0.05 units), joined with a width
  tolerance of 0.04 x width, so pressure is kept only where it shows; grid 0.1 units, 1 ms, 1/100
  pressure; tilt only for a tool that draws with it (the pencil); twist dropped.
- **least**: 0.15 x width, width 0.1 x width, grid 0.25, 4 ms, 1/20 pressure.

Retention is a separate setting, not yet decided: `keep`, `drop-after-convert`, `never-store`.
