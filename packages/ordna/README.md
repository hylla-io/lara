# ordna

ordna (Swedish: "to arrange") lets an agent act on a notebook page. The learner summons it, talks to
it, and it moves things, tidies drawings, marks and converts sections, edits converted text, adds
text boxes and portals, makes pages and files them.

It is a small library with no dependencies: plain TypeScript, browser-safe, no clock, file or
network. It reads a page as plain data and writes log entries; the host appends them, calls the
model and draws the page. It could be its own repository.

The rules it keeps:

- **The agent acts at once, and one turn is one undo.** Every entry of a turn carries
  `meta.group`, and the turn's record (`agent.turn`) holds the plan to take it back.
- **The learner's ink is never deleted.** A move copies strokes under new ids and hides the old
  ones (as the page's own move does). A tidy lays a *neat layer* over the ink and hides nothing;
  one tap (`show: "ink"`) shows the ink again.
- **It helps and arranges; it does not do the learner's mathematics unless asked.** The system
  prompt says so.
- **The sheet says which model answered and what it cost:** the turn record holds `model` and
  `cost`.

## The parts

| File | What it does |
| --- | --- |
| `spec.ts` | A tiny table language: one table gives the strict reader, the JSON Schema, the TypeScript type and test examples. |
| `vocabulary.ts` | The actions, as tables, and the limits of a turn. |
| `validate.ts` | The strict reader: the tables, then totals over the turn and places inside the page. |
| `cluster.ts` | Loose ink in groups, by closeness. Group ids come from stroke ids. |
| `digest.ts` | The page as the agent sees it, within a budget in characters. |
| `apply.ts` | A turn to entries, intents and problems; `inverse` for undo. |
| `entries.ts` | The new entry kinds, the undo plan, and `projectView` (the fold of what ordna writes). |
| `model.ts` | The JSON Schema, tool definitions, system prompt, user message, `parse` with one repair round. |
| `tidy.ts` | Tidy by rule, with no model: lines, rectangles, ellipses, arcs, polylines, arrows. |

## The page the agent sees

`digest(view, { budget, picture, projects })` gives compact JSON. Every item is named by the
reference an action takes:

```json
{
  "page": "forces", "title": "Forces", "visible": {"x":0,"y":0,"w":1000,"h":800},
  "bounds": {"x":0,"y":0,"w":1000,"h":800},
  "sections": [{"ref":"section:r2","rect":{"x":390,"y":0,"w":60,"h":40},"kind":"text","state":"converted","strokes":1,"text":"F = ma"}],
  "ink": [{"ref":"group:g1x9k2","rect":{"x":0,"y":0,"w":48,"h":24},"strokes":2}],
  "textBoxes": [{"ref":"text:t1","rect":{"x":0,"y":300,"w":200,"h":60},"text":"Remember units"}],
  "neat": [],
  "portals": [{"ref":"portal:p1","at":[230,20],"to":{"page":"p2","x":0,"y":0}}],
  "omitted": {"ink": 4, "note": "Items far from the screen or small were left out …"}
}
```

Items go in biggest and nearest the middle of the screen first; a long text is cut before an item
is dropped; what was left out is counted. The picture (the part on screen) is the caller's; it
travels as an image part and is not counted in the budget.

## The vocabulary

A reply is `{ "actions": [ … ] }`, each action an object whose `do` names it. Places are page
units (x right, y down), the same as the ink. A rect is `{x, y, w, h}`, a point `[x, y]`.
LaTeX goes between `$` signs.

| Action | Fields | Compiles to |
| --- | --- | --- |
| `move` | `items` (refs), `dx`, `dy` | `stroke.add` copies + `stroke.hide` originals; `canvas.region.set`; `canvas.portal.set`; `canvas.neat.set` |
| `resize` | `section`, `rect` | `canvas.region.set` (lasso scaled, ink not) |
| `align` | `items` (2+), `how`: left, right, top, bottom, centre-x, centre-y | moves |
| `distribute` | `items` (3+), `how`: horizontal, vertical | moves; the ends stay |
| `tidy` | `target` (section or group), `shapes`, `labels` | `canvas.neat.set` (**new**) |
| `editText` | `section`, `as`: text, latex, `value` | `canvas.region.state` converted, `base` = the heads |
| `convert` | `target`, `as`: text, latex, lean, graph, image, auto | `canvas.region.set` for loose ink, then an **intent** the host performs |
| `makeSection` | `from` (a group ref or a rect), `title`? | `canvas.region.set` |
| `newPage` | `name`? | `page.create` |
| `fileInProject` | `page`, `project` | an **intent** for pärm |
| `addText` | `rect`, `text` | `canvas.region.set` (no ink) + `canvas.region.state` converted text |
| `addPortal` | `from` {x, y, region?}, `to` {page, x, y, region?}, `label`? | `canvas.portal.set`, by "agent" |
| `say` | `text` | the chat reply (in the turn record) |
| `ask` | `question` | a question for the learner (in the turn record) |

Shapes: `line {a, b}`, `arrow {a, b, heads: end|both}`, `polyline {points, closed}`,
`rect {x, y, w, h}`, `ellipse {cx, cy, rx, ry, rotation}`, `arc {cx, cy, r, start, sweep}`
(angles in radians, y down). Labels: `{at, text, size}`.

Limits of one turn: 40 actions, 400 shapes, 200 labels, 8000 polyline points, 200 items a move,
4 says, 1 ask; places inside the page's bounds widened by half their larger side (at least 1000).
Every refusal names its path and says why: `actions[2].shapes[0].sweep: must be from -7 to 7, not 9`.

## A turn

```ts
import { apply, digest, inverse, parse, systemPrompt, userMessage, contextOf, responseFormat } from "ordna";

const d = digest(view, { picture });
const messages = [userMessage(d, "Make my force diagram neat and put the formula next to it", history)];
// The host calls the model with systemPrompt() and responseFormat() (or toolDefinitions()).
let parsed = parse(replyText, contextOf(view));
if (!parsed.ok) { /* send parsed.repair once; then parse again; then give up */ }
const turn = { id: "k3f9a", page: view.page, actions: parsed.reply.actions, request, model: "claude (on your Mac)", cost };
const result = apply(turn, view);  // { entries, intents, problems, reply: { say, ask }, undo }
// Append result.entries; perform result.intents; show result.reply and result.problems.
// Undo: inverse(result.undo, viewNow).entries — or read the plan back from the agent.turn entry.
```

A reply the model might send:

```json
{"actions": [
  {"do": "tidy", "target": "group:g1x9k2",
   "shapes": [{"k": "arrow", "a": [100, 200], "b": [220, 200], "heads": "end"},
              {"k": "rect", "x": 60, "y": 170, "w": 40, "h": 60}],
   "labels": [{"at": [225, 190], "text": "$F$", "size": 16}]},
  {"do": "move", "items": ["section:r2"], "dx": 0, "dy": 120},
  {"do": "say", "text": "I drew your diagram neatly over your sketch and moved $F = ma$ below it. Tap the diagram to see your ink."}
]}
```

## Safety of apply

- **Idempotent.** Ids made in a turn come from the turn id and a counter; the same turn applied
  twice writes the same entries, and a turn already on the page (`view.turns`) writes nothing.
- **Conflict-safe.** An item gone since the page was described is skipped and named in
  `problems`; the rest is done. A group ref names its strokes (its id is their hash), so a
  group whose ink changed is "not on the page now".
- **Careful undo.** Each undo step checks that its thing is still as the turn left it (a short
  fingerprint); one the learner changed since stays as it is and is named.

## Tidy by rule

`tidyByRule(view, ref)` makes the same `tidy` action with no model, so "make this neater" works
offline: near-straight strokes become lines (snapped level or upright within 6°), closed strokes
that hug their box become rectangles, ones at an even distance from their middle ellipses (circles
when the radii are within 10%), other closed ones polygons, strokes on one circle arcs, a few
straight runs open polylines, and a line with a V or two barbs at an end an arrow. Writing and
squiggles are left as ink. Apply it as a turn with `model: "rule"`. linje has a fuller recogniser
(`shape/recognise.ts`); this one is small on purpose so ordna has no dependency.

## Tests

`bun test` in this folder. Table tests for each action's validation and its apply and undo round
trip, the digest's budget, clustering, schema and reader agreement (examples generated from the
tables, and every one-place mutation of them, checked by the reader and by a separate JSON Schema
checker), parse and repair, and tidy by rule on synthetic noisy strokes.

Wiring into the app: [docs/wiring.md](docs/wiring.md).

Licence: Apache-2.0.
