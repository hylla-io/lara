# Wiring ordna into Lära

What is owed, file by file, to make the agent act on a notebook page. ordna itself is done and
tested; nothing below is done yet. Paths are from the repository root.

## 1. lara-delat: three new kinds, one meta field, two folds

ordna writes only lara-delat's existing kinds for everything that has one (checked: every
existing-kind payload ordna writes reads under `readChange` today, once `meta.group` is taken).
What is new:

### 1a. `meta.group` on any entry — `apps/lara-delat/src/kinds.ts`

`meta()` reads `exactKeys(value, "meta", [], ["seen"])`; today it refuses `group` ("meta has an
unknown key group"), which makes the whole entry unreadable. Owed:

- `ChangeMeta` gains `readonly group?: string` (1 to 64 of a-z, 0-9 and -, as ordna writes
  `turn-<turn id>` and `turn-<turn id>-undo`).
- `meta()` takes `"group"` as optional and checks it.
- Until this lands, call `apply(turn, view, { groupInMeta: false })`: the turn's `agent.turn`
  record still holds the undo plan, so one undo still takes back the whole turn.

### 1b. `canvas.neat.set` and `canvas.neat.remove` — `apps/lara-delat/src/canvas.ts`, `kinds.ts`

```ts
| { kind: "canvas.neat.set"; v: 1; page: string; neat: NeatLayer; meta?: ChangeMeta }
| { kind: "canvas.neat.remove"; v: 1; page: string; neat: string; meta?: ChangeMeta }

interface NeatLayer {
  id: string;                       // a canvas id (readCanvasId)
  rect: CanvasRect;
  cover: { strokeIds: string[]; region?: string };   // the link back to the ink
  shapes: NeatShape[];              // ≤ 400; see packages/ordna/src/view.ts
  labels: { at: [number, number]; text: string; size: number }[];   // ≤ 200, text ≤ 500
  show: "neat" | "ink" | "both";
  by: "agent" | "rule";
  model?: string;                   // 1 to 200 characters, with by "agent"
}
type NeatShape =
  | { k: "line"; a: Pt; b: Pt } | { k: "arrow"; a: Pt; b: Pt; heads: "end" | "both" }
  | { k: "polyline"; points: Pt[]; closed: boolean } | { k: "rect"; x; y; w; h }
  | { k: "ellipse"; cx; cy; rx; ry; rotation } | { k: "arc"; cx; cy; r; start; sweep };
```

- `canvas.ts`: `readNeatLayer(v, where)` with the same limits as `packages/ordna/src/vocabulary.ts`
  (`LIMITS`, `MAX_COORD`); export `KIND_CANVAS_NEAT_SET`, `KIND_CANVAS_NEAT_REMOVE`.
- `kinds.ts`: add both to `CHANGE_KINDS`, `Change`, `readChange`; `targetsOf` gives
  `"neat:<page>/<id>"`.
- `board.ts`, `foldCanvas`: neat layers fold like portals (set makes or replaces; remove ends
  the id for good; listed by creation time, then id). `Canvas` and `FoldedCanvas` gain
  `neat: readonly CanvasNeat[]` and `usedNeat`.
- The ink is **not** hidden by an entry. Drawing rule: a stroke in a live layer's
  `cover.strokeIds` is drawn only when that layer's `show` is `"ink"` or `"both"` ("both":
  the ink faint under the neat layer). One tap = one `canvas.neat.set` with the new `show`.

### 1c. `agent.turn` — `apps/lara-delat/src/kinds.ts` (or its own `agent.ts`)

```ts
| { kind: "agent.turn"; v: 1; page: string; turn: string; state: "applied" | "undone";
    model?: string; cost?: { usd?: number; inputTokens?: number; outputTokens?: number };
    request?: string; say?: string[]; ask?: string;
    undo?: UndoPlan; problems?: { path: string; reason: string }[]; meta?: ChangeMeta }
```

`UndoPlan` is `packages/ordna/src/entries.ts`'s: steps of existing-kind entries (with a guard
fingerprint) and stroke swaps, and the host's intents. The reader may check its outline and leave
the steps to ordna, as stroke payloads are left to linje. `targetsOf`: `"turn:<page>/<turn>"`.
A new fold `foldTurns(entries, page)`: per turn the last state, with model, cost, say, ask and
the undo plan — the sheet's history and `PageView.turns`. The payload limit (256 KB) holds: a
plan carries ids and region shapes, not stroke samples.

### 1d. by "agent" on a text result (optional) — `canvas.ts`, `kinds.ts`, `board.ts`

Today an edit or a text box the agent writes is `by: "reader"` with `model` set to the
agent's model (the contract allows it). If the owner wants "written by the agent" kept apart:
`canvas.region.state.by` takes `"agent"` (with `model`), and ordna is called with
`{ agentBy: "agent" }`.

### 1e. Hand ordna its view

A small adapter (in the app that calls ordna, not in lara-delat): `PageView` from
`foldStrokes` (visible strokes, and the hidden ones the store still has), `foldCanvas`
(`regions`, `portals`, `heads` as a plain object, the new `neat`), `foldTurns`,
`foldPagesOf` (`pages` with stroke counts), the view's visible rect, and the page's paper.

## 2. lara-server: `POST /api/agent/turn` — `apps/lara-server/src/agent-route.ts` (new)

Modelled on `tutor-route.ts` and its wiring in `index.ts`:

- Body: `{ page, request, visible, picture?: { mediaType, data, rect } }` (the picture is the
  part on screen, made by the page; capped like region pictures).
- Builds the view (1e), `digest(view, { picture, projects })` with pärm's projects, then
  `systemPrompt()` and `userMessage(digest, request, history)` (history from `foldTurns`).
- Model: the tutor's harness (`lara-larare`'s `tutorModel`, Claude Code on the Mac) when
  `LARA_TUTOR` is set; it takes the JSON reply form (`responseFormat()` where the transport
  supports it, else the system prompt's "one JSON object" and `parse`).
- `parse(reply, contextOf(view))`; on failure send `parsed.repair` once
  (`nextStep`), then give up with the problems.
- Turn id: the server's (`TURN_ID`: 1 to 48 of a-z, 0-9, -). `apply(turn, view)`; append the
  entries through the canvas store's log as device "mac-page"; perform intents: `convert` →
  the existing convert path (`convert.ts`) for that region; `file` → pärm's `moveItem`.
- Ledger: `data/ledger-agent.jsonl` (uttag's `jsonlLedger`), cost read as `spend.ts` reads the
  tutor's; the turn's `cost` and `model` go into `agent.turn`.
- Daily cap: `AGENT_MAX_CALLS_PER_DAY`, as `TUTOR_MAX_CALLS_PER_DAY`; a repair round counts.
- `POST /api/agent/undo` `{ page, turn }`: read the plan from `foldTurns`, `inverse(plan,
  view)`, append, perform intents' undo (pärm's `undoMove` for a filing), answer with
  `problems` (what stayed as it was).
- `GET /api/agent?page=` — the sheet's history (from `foldTurns`) and which model answers.
- `CONTRACT.md`: a section "Agent on a page" for the three routes.

## 3. lara-sida: the sheet and undo

- `apps/lara-sida/src/agent-sheet.ts` (new, plain data) and its view in `ink-page.ts`: a sheet
  summoned from the canvas (a toolbar button and a key), a text field, the history (say and ask,
  maths rendered as in text blocks, `canvas-text.ts`'s runs), one line naming the model and
  what the turn cost, and `problems` in plain words. Rule Zero: focus moves into the sheet and
  back, every control named, replies announced.
- Drawing the neat layer: `canvas-layers.ts` / `ink-page.ts` draw `neat` shapes and labels as
  vector over the committed ink, hide covered strokes by the layer's `show`, and offer "Show my
  ink" on the layer (one tap: `canvas.neat.set` with `show: "ink"`).
- Undo: `apps/lara-yta/src/board.ts`'s `Op` gains `{ kind: "agent"; turn: string }`; its
  undo calls `POST /api/agent/undo` (or, on the device, `inverse` locally); redo is not
  offered for an agent turn (its ids are spent); the learner asks again.
- `canvas-api.ts`: the three routes; `canvas-sync.ts`: the new kinds pass through sync as any.

## 4. The device path (Mac off) — `apps/lara-sida/src/device-agent.ts` (new)

As `device-tutor.ts`: the same ordna calls over the device's model through the host's
connection (`packages/uttag/src/connection-transport.ts`, an OpenAI-compatible connection). Use
`responseFormat()` (`response_format: json_schema`, strict) or `toolDefinitions()` with
`fromToolCalls`. Entries are appended to the device's log and sync to the Mac. Daily cap with
uttag's `day-tokens.ts`; the cost shown is the connection's reported cost. `convert` intents use
`device-convert.ts`; `file` intents pärm's `moveItem` on the device's log.

## 5. Tidy by rule

"Make this neater" with no model (offline, or before the model answers): `tidyByRule(view,
ref)` → a turn `{ id, page, model: "rule", actions: [tidy, say] }` → `apply`. It needs no route.
