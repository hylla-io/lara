# The page-server contract

What lara-server answers, as the code has it. This file is the one description of it; change it
with the code. Paths are exact. "JSON error" means a body `{ "error": <code>, "message": <text> }`
with `Content-Type: application/json`. Every API answer has `Cache-Control: no-store`.

## Every request

| When | Status | Body |
| --- | --- | --- |
| The Host header does not name this server | 403 | text |
| A handler throws | 500 | text `server error`; under `/api/` JSON error `server` |

## Who can reach what

The server listens on 127.0.0.1, so any program on this Mac can reach every `/api/` endpoint,
the export included. With `--tailscale` it also listens on its tailnet address, so every device
the tailnet lets reach this Mac can do the same: read and write the notebook, the graph and the
mastery history, and download every note through `/api/export`. Nothing under `/api/` asks who is
calling; the Host and Origin checks stop other web sites, not other devices. A paired device holds
a secret and can reach `/sync/` only with signed requests; pairing gives no extra reach to
`/api/`, which is open to it anyway when it is on the tailnet. Start the server with
`--no-export` to turn the export off, and limit the tailnet's access rules to your own devices.

## Writes to /api/

Every POST or PUT to `/api/`: Origin absent or this server's own; `Content-Type: application/json`;
body at most 8 MiB. Every endpoint, the stroke endpoints too, answers a refusal as a JSON error.

| When | Status | error |
| --- | --- | --- |
| Not GET or POST (export: not GET; graph and hand: not GET or PUT) | 405 | `method` |
| Another Origin | 403 | `origin` |
| Not `application/json` | 415 | `content-type` |
| Body over 8 MiB | 413 | `too-large` |
| Storage full (the page or byte cap) | 507 | `full` |
| Unknown path | 404 | `not-found` |

## Strokes

- `GET /api/strokes?page=<id>` → 200 `{ page, strokes: StrokeJsonV1[] }` (visible strokes, oldest first); 400 `bad-request` bad page.
- `POST /api/strokes?page=<id>`, body a linje stroke → 200 `{ stored: boolean, id }`; 400 `bad-request` bad page or stroke; 507 `full`.
- `POST /api/strokes/hide?page=<id>`, body `{ ids: string[] }` → 200 `{ hidden: n }`; 400 `bad-request`; 507 `full`.
- `POST /api/strokes/show?page=<id>`, body `{ ids: string[] }` → 200 `{ shown: n }`; 400 `bad-request`; 507 `full`.

Every refusal is a JSON error with a `message` a person can read, also 403, 405, 413 and 415 from
the table above.

## Pages

- `GET /api/pages` → 200 `{ pages: PageSummary[] }`, newest first. `PageSummary` is
  `{ id, title, created, updated, strokes }` (times in epoch ms, strokes = visible count).
- `POST /api/pages`, body `{ title?: string }` → 200 `{ page: PageSummary }`; 400 `bad-request`; 507 `full`.
- `POST /api/pages/<id>/rename`, body `{ title: string }` → 200 `{ page }`; 400 `bad-request`; 404 `not-found`.

## Config

- `GET /api/config` → 200 `{ reader, math, limits }`:
  - `reader`: `{ ready: true, model, providers }` or `{ ready: false, why }`.
  - `math`: `{ ready: true }` only when FUNDERA_SECRET is set and the math service's
    `GET /health` answered 200 within the last 30 seconds; else `{ ready: false, why }`.
  - `limits`: `{ maxUsdPerDay, spentUsdToday }`.

## Reading

- `POST /api/read`, body `{ page, strokeIds: string[], box: {x,y,w,h}, image: { mediaType: "image/png", data: base64 } }`
  → 200 `{ id, reading }`.
  - 400 `bad-request`: not JSON, bad page, ids, box, media type or base64.
  - 413 `too-large`: the picture is over 6 MB (8 MiB of base64), or the body is over 8 MiB.
  - 402 `limit`: the read would pass today's spending cap.
  - 502 `reader-failed`: the reader failed, or its reading is too large to keep.
  - 503 `no-reader`: no reader is set up.
  - 507 `full`: storage is full.
- `GET /api/readings?page=<id>` → 200 `{ readings: ReadingRecord[] }`; 400 `bad-request`.
  `ReadingRecord` is `{ id, page, strokeIds, box, reading, corrected?: { blocks }, time }`.
- `POST /api/readings/<id>/correct`, body `{ blocks: Block[], reason: "misread" | "my-change" }`
  → 200 `{ reading: ReadingRecord }`; 400 `bad-request`; 404 `not-found`; 507 `full`.
  A `misread` correction also teaches the style sheet.

Readings are kept in the change log as `reading.add` entries (payload `{ v: 1, page, reading, box,
strokeIds, result, meta? }`, `result` the reader's Reading) and corrections as `reading.correct`
entries (`{ v: 1, page, reading, blocks, reason, meta? }`), both aimed at `reading:<page>/<id>`
(see lara-delat). Readings stored earlier as `note.text` entries are still read.

## Study (the concept graph and mastery)

The graph is `data/graph.json` (karta's JSON form) and the mastery history `data/mastery.json`
(`{ v: 1, histories: { <concept id>: [{ at, grade, credit }] }, reveals?: [{ at, problem }] }`), each replaced whole and
atomically. karta does all graph logic; times come from the server's clock. A concept is mastered
when karta's scheduler gives it a recall strength of at least 0.8 now. A stored file that does not
read answers 500 `store` and is left as it is.

- `GET /api/graph` → 200 `{ graph, mastered: string[] }`; `graph` is karta's Graph JSON, or an
  empty graph when none is stored; `mastered` is in graph order.
- `PUT /api/graph`, body `{ graph }` → 200 `{ graph, mastered }` once karta's shape reader and
  checker find no fault; 422 `bad-graph` with `faults: [{ id?, message }]` otherwise; 400
  `bad-request` when the body is not JSON or has no `graph`.
- `GET /api/concept/<id>` (the id URI-encoded) → 200 `{ explain }`, the Explanation karta's
  `explain(graph, id, mastered)` gives (its `value`, not the ok wrapper), with every problem made
  public: `{ id, statement, concepts, difficulty, answer: { kind, options? }, hintCount, span?,
  redistributable? }`. No answer value, hint or solution is sent; a choice keeps its options
  (`{ id, blocks }`). 404 `not-found`; 422 `bad-graph` with `faults` when karta cannot explain it.
- `POST /api/problem/<id>/hint`, body `{ n }` (a whole number from 0) → 200 `{ n, hint: Block[],
  hintCount }`, the nth hint only; 400 `bad-request`; 404 `not-found` (no such problem, or no hint n).
- `POST /api/problem/<id>/check`, body `{ answer }` → 200 `{ verdict: "right" | "wrong" }` or
  `{ verdict: "cannot-check", why }`. A number (or numeric text) and a choice (a list of option ids)
  are graded by karta; an expression (SymPy text, at most 2000 characters) goes to the math
  service's `/equal`, and only its verdict is used ("unknown", a 422 or no service is
  "cannot-check"); a proof or free answer is "cannot-check". The answer itself is never sent.
  404 `not-found`; 400 `bad-request`.
- `POST /api/problem/<id>/reveal`, body `{}` or empty → 200 `{ solution: Block[] }`, and the
  reveal is recorded in the mastery file as `reveals: [{ at, problem }]`; a reveal is not a review
  and changes no schedule. 404 `not-found`; 507 `full`.
- `GET /api/next` → 200 `{ frontier: [{ id, title, one_line }] }`: karta's frontier over the
  stored mastery, in graph order.
- `POST /api/mastery`, body `{ concept, grade: "again" | "hard" | "good" | "easy" }` → 200
  `{ mastered: string[], due: [{ id, at }] }` (`at` in epoch ms, soonest first). The review and the
  credit karta lets flow along `encompasses` edges are stored. 400 `bad-request`; 404
  `not-found` (no such concept); 507 `full` (the history would pass 8 MiB).
- `POST /api/plan`, body `{ goal: string[], minutesPerDay, days }` (minutes above 0 and at most
  1440; days a whole number from 1 to 366) → 200 `{ plan }`, the StudyPlan karta's `plan` gives
  (its `value`), starting now, with the stored mastery and review history; 400 `bad-request`; 422
  `bad-plan` with `faults` when karta refuses (an unknown goal, too few minutes for one item).

## Math

- `POST /api/math/<op>`, op one of simplify, expand, factor, diff, integrate, solve, limit,
  series, evaluate, equal, check-steps; the body is passed to the math service as it is.
  → the service's status and JSON body; 404 `not-found` (no such op); 413 `too-large` (over
  256 KiB); 503 `no-math` (no secret, no answer in 15 s, refused secret, or not JSON).
  `check-steps` takes `{ steps: string[], syntax: "latex" }` and answers 200 only
  `{ pairs: [{ from, to, verdict }] }`: the service's reason and counterexample are removed here,
  since they can show the right line; an answer that does not read is 503 `no-math`.

## The hand (handstil)

The person's hand is `data/hand.json` and the trainer progress `data/hand-progress.json`, each
replaced whole and atomically. handstil is not a dependency of this server, so a hand is checked
here only by its outline: a JSON object with `format: "handstil.hand"` and a whole `version` from
1, at most 4 MiB as JSON; progress likewise with `format: "handstil.trainer"`. The page runs
handstil's own validator before it sends one. Every save is also a change-log entry of kind
`hand.save`, payload `{ v: 1, hand: <sha256>, handBytes, progress?: <sha256>, progressBytes?,
meta: { seen } }`, the bytes kept in the blob store under that sha256, so a paired device can fetch
them by `/sync/blob/<sha256>`.

- `GET /api/hand` → 200 `{ hand: Hand | null, progress: TrainerProgress | null }`; 500 `store`
  when a stored file does not read.
- `PUT /api/hand`, body `{ hand, progress? }` → 200 `{ ok: true }`; without `progress` the stored
  progress stays. 422 `bad-hand` (not of the outline, or too large); 400 `bad-request`; 507 `full`.
- `POST /api/hand/trace`, body `{ image: { mediaType: "image/png" | "image/jpeg" | "image/webp",
  data: base64 }, expect?: string }` (`expect`: the characters on the image, in order, at most
  400) → 200 `{ letters: [{ char, samples: [{ paths: [[[x, y], ...]], box: { x, y, w, h } }] }] }`,
  one sample per written copy, grouped by character in order of first appearance. Coordinates are
  fractions of the image (0 to 1, y down). The model's reply is checked here: at most 200
  characters, 8 polylines a character, 120 points a polyline, 12,000 points in all; points kept
  inside the image, repeats dropped; one repair round. A reply that still differs from `expect`
  after the repair is kept. The page runs handstil's own cleaning on what it takes. 400
  `bad-request`; 413 `too-large` (base64 over 6 MiB); 402 `limit`; 502 `reader-failed`; 503
  `no-reader`.
- `POST /api/hand/advise`, body `{ say: string }` (1 to 2000 characters) → 200 `{ adjustments:
  [{ glyph?, setting, change: number, why }], explain }`, each in handstil's Adjustment form plus
  the agent's reason. The server describes the stored hand itself (settings, metrics, and per glyph
  variants, strokes, points, samples, advance, mean spread and own jitter; at most 16,000
  characters) and asks the model for `{ glyph | null, setting, change: { kind: "scale" | "set" |
  "add", value }, why }`; it converts each to handstil's form (whole-hand: add as is, set and
  scale against the current value; a glyph change keeps handstil's kind) and applies none. At most
  12; `why` cut to 300 characters, `explain` to 1500. The page checks them with handstil and
  applies only those the person accepts. 404 `no-hand` (none stored); 400 `bad-request`; 402
  `limit`; 502 `reader-failed`; 503 `no-reader`.

Both agent calls use the reader's model and its daily cap, tagged `lara-hand-trace` and
`lara-hand-advise` in the ledger.

## Export

With `--no-export` both answer 403 `export-off`.

- `GET /api/export?page=<id>` → 200 one JSON document `{ v: 1, page: PageSummary, strokes, readings }`
  (visible strokes; readings with their newest correction), as an attachment `lara-<id>.json`;
  400 `bad-request`; 404 `not-found`.
- `GET /api/export` → 200 `application/jsonl`, one such document per line, every page, newest
  first, streamed page by page, as an attachment `lara-notes.jsonl`. A page that cannot be read
  ends the stream early with an error.

## The page and the applet (GET and HEAD only, else 405)

- `/assets/<bundle>.js`: the page's built scripts.
- `/applet/...`: the page's offline copy and its manifest (see lara-delat). 404 when absent.
- Any other path: a file under the static root; `/` is `index.html`. 400 for a bad path; 404 for a
  missing or dot file.

## Sync (signed, see lara-delat; errors as text)

`/sync/push` (POST), `/sync/pull` (GET), `/sync/blobs/missing` (POST), `/sync/blob/<sha256>`
(PUT, GET). 401 for any unsigned or replayed request, 413 over 32 MiB (a blob over its own cap),
400 for a bad body, 404, 405, 503 when the server cannot record the request, 507 when full.

## Starting with the math service: `up`

`bun apps/lara-server/src/index.ts up [the usual flags] [--no-math]` starts the math service, then
the page server. It spawns `uv run python -m fundera --port <free loopback port>` in
`services/fundera` directly (an argument list, no shell), with a fresh random secret made in
memory and given only in the child's environment (`FUNDERA_SECRET`) and to the math door; it
never takes ports 8790 or 8791. With a folder `services/fundera/lean-project` it also sets
`FUNDERA_LEAN_PROJECT`. It waits up to 120 s for the child's `/health`. When the service or uv
is missing, the child ends early or is not healthy in time, it says so in one line and serves
without math. On SIGINT, SIGTERM or exit it stops the child (SIGTERM). `--no-math` starts no child.

## The math service address

FUNDERA_URL (default `http://127.0.0.1:8791`) must be http on 127.0.0.1, localhost or [::1], or
the server does not start. With `--allow-remote-math` it may instead be any https address.
