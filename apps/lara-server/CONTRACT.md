# The page-server contract

What lara-server answers, as the code has it. This file is the one description of it; change it
with the code. Paths are exact. "JSON error" means a body `{ "error": <code>, "message": <text> }`
with `Content-Type: application/json`. Every API answer has `Cache-Control: no-store`.

## Every request

| When | Status | Body |
| --- | --- | --- |
| The Host header does not name this server | 403 | text |
| A handler throws | 500 | text `server error` |

## Writes to /api/

Every POST to `/api/`: Origin absent or this server's own; `Content-Type: application/json`;
body at most 8 MiB. The stroke endpoints answer a refusal as one line of text (the page shows it);
every other endpoint answers a JSON error.

| When | Status | error |
| --- | --- | --- |
| Not GET or POST (export: not GET) | 405 | `method` |
| Another Origin | 403 | `origin` |
| Not `application/json` | 415 | `content-type` |
| Body over 8 MiB | 413 | `too-large` |
| Storage full (the page or byte cap) | 507 | `full` |
| Unknown path | 404 | `not-found` |

## Strokes (errors as text)

- `GET /api/strokes?page=<id>` → 200 `{ page, strokes: StrokeJsonV1[] }` (visible strokes, oldest first); 400 bad page.
- `POST /api/strokes?page=<id>`, body a linje stroke → 200 `{ stored: boolean, id }`; 400 bad page or stroke.
- `POST /api/strokes/hide?page=<id>`, body `{ ids: string[] }` → 200 `{ hidden: n }`; 400.
- `POST /api/strokes/show?page=<id>`, body `{ ids: string[] }` → 200 `{ shown: n }`; 400.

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

## Math

- `POST /api/math/<op>`, op one of simplify, expand, factor, diff, integrate, solve, limit,
  series, evaluate, equal, check-steps; the body is passed to the math service as it is.
  → the service's status and JSON body; 404 `not-found` (no such op); 413 `too-large` (over
  256 KiB); 503 `no-math` (no secret, no answer in 15 s, refused secret, or not JSON).

## Export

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

## The math service address

FUNDERA_URL (default `http://127.0.0.1:8791`) must be http on 127.0.0.1, localhost or [::1], or
the server does not start. With `--allow-remote-math` it may instead be any https address.
