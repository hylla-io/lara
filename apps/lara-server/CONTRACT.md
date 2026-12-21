# The page-server contract

What lara-server answers, as the code has it. This file is the one description of it; change it
with the code. Paths are exact. "JSON error" means a body `{ "error": <code>, "message": <text> }`
with `Content-Type: application/json`. Every API answer has `Cache-Control: no-store`.

## Every request

| When | Status | Body |
| --- | --- | --- |
| The Host header does not name this server | 403 | text |
| A handler throws | 500 | text `server error`; under `/api/` JSON error `server` |

The Host must be a loopback name (`127.0.0.1`, `localhost`, `[::1]`), the address the listener
is bound to, or an `--allow-host` name, each with no port or this server's port. The server sets
no cookies; nothing it answers depends on one.

## Behind an HTTPS door: `--behind-https`

For an HTTPS proxy in front of the loopback listener, such as `tailscale serve`: the browser
speaks https to the proxy, the proxy speaks http to this server. Start with `--behind-https
--allow-host <mac>.<tailnet>.ts.net` (the flag needs at least one `--allow-host`). Then:

- A request whose Host is an `--allow-host` name came through the proxy: its scheme is https, so
  a write's Origin must be exactly `https://<that Host>` (for example
  `https://mac.tail1.ts.net` or `https://mac.tail1.ts.net:8443`); its Host may carry the
  proxy's own port, since the name alone stops DNS rebinding; and every answer to it carries
  `Strict-Transport-Security: max-age=31536000` (no `includeSubDomains`: ts.net names are not
  all ours).
- A loopback Host keeps http: a write's Origin is `http://127.0.0.1:<port>` and so on, and
  no HSTS is sent.
- `X-Forwarded-Host` and `X-Forwarded-Proto` are read only with the flag, only on the loopback
  listener (nothing off this Mac reaches it), only after the Host itself passed, and only when
  they say `https` and name an `--allow-host` name; then that name is the Host for the Origin
  check and HSTS. Any other forwarded header is ignored. Without the flag no forwarded header is
  ever read.

Without the flag nothing changes: the scheme is the listener's own (https only on the Tailscale
listener with `--tls-cert`).

## Who can reach what

The server listens on 127.0.0.1, so any program on this Mac can reach every `/api/` endpoint,
the export included. With `--tailscale` it also listens on its tailnet address, so every device
the tailnet lets reach this Mac can do the same: read and write the notebook, the graph and the
mastery history, and download every note through `/api/export`. Nothing under `/api/` asks who is
calling; the Host and Origin checks stop other web sites, not other devices. A paired device holds
a secret and can reach `/sync/` only with signed requests; pairing gives no extra reach to
`/api/`, which is open to it anyway when it is on the tailnet. An `/api/` call that carries any of
the four `x-zs-*` headers (ro signs every `appletHost.request` with the device's pairing
secret, exactly as a `/sync/` request) must verify as `/sync/` checks it: a known device, the
signature over method, path and query, time, nonce and the body's sha256, a time within 120
seconds, a nonce not seen before; else 401 `unsigned` (413 `too-large` over 32 MiB, 503 `busy`
when the nonce memory is full). A call with none of them is answered as before. Start the server with
`--no-export` to turn the export off, and limit the tailnet's access rules to your own devices.
Behind `tailscale serve` (`--behind-https`) the server listens on 127.0.0.1 only, but the proxy
lets every device the tailnet lets reach this Mac do the same through it.

## Writes to /api/

Every POST, PUT or DELETE to `/api/`: Origin absent or this server's own (`<scheme>://<Host>`,
the scheme as above); for POST and PUT also `Content-Type: application/json` (a DELETE has no
body, and as a method a cross-site browser must ask about first, it needs none);
body at most 8 MiB, except `PUT /api/hand` and `POST /api/hand/advise`, whose body may be 12 MiB
and 64 KiB (12,648,448 bytes): a 4 MiB hand with an 8 MiB progress, and
`POST /api/canvas/region/<id>/convert`, whose body may be 8 MiB and 64 KiB (8,454,144 bytes): the
base64 of a 6 MiB PNG and the JSON around it, and `POST /api/ops`, whose body may be 4 MiB
(4,194,304 bytes). Every endpoint, the stroke
endpoints too, answers a refusal as a JSON error.

| When | Status | error |
| --- | --- | --- |
| Not GET or POST (export and search: not GET; graph and hand: not GET or PUT; a section by id: not POST or DELETE; the canvas routes: see "The canvas") | 405 | `method` |
| Another Origin | 403 | `origin` |
| Not `application/json` | 415 | `content-type` |
| Body over its limit (8 MiB; the hand routes above, 12 MiB and 64 KiB; convert, 8 MiB and 64 KiB; ops, 4 MiB) | 413 | `too-large`, message `the request is larger than <n> bytes` |
| Storage full (the page or byte cap) | 507 | `full` |
| Unknown path | 404 | `not-found` |

## Strokes

- `GET /api/strokes?page=<id>[&since=<cursor>]` → 200 `{ page, strokes: StrokeJson[], hidden: string[], cursor }`
  (visible strokes, oldest first; see "Syncing strokes: ops" for `since`, `hidden` and `cursor`);
  400 `bad-request` bad page, or a `since` this server did not give.
- `POST /api/strokes?page=<id>`, body a linje stroke → 200 `{ stored: boolean, id }`; 400 `bad-request` bad page or stroke; 507 `full`;
  409 `ink-not-stored` when the settings say `ink.keep: "never-store"` (see "The canvas").

A stroke is linje's JSON form, version 1 or 2 (`v`): linje writes 2 only for a stroke with a
`twist` channel or a clean `shape`, else 1, and reads both. Any other version is 400
`bad-request`. A stroke is sent back in the version it was stored in. Change-log entries and
sync carry both versions too (see lara-delat).
- `POST /api/strokes/hide?page=<id>`, body `{ ids: string[] }` → 200 `{ hidden: n }`; 400 `bad-request`; 507 `full`.
- `POST /api/strokes/show?page=<id>`, body `{ ids: string[] }` → 200 `{ shown: n }`; 400 `bad-request`; 507 `full`.

Every refusal is a JSON error with a `message` a person can read, also 403, 405, 413 and 415 from
the table above.

## Syncing strokes: ops

The page keeps all ink on the device first and tells the server in the background. The contract
the page builder and this server hold to, word for word as it was given:

THE SYNC CONTRACT (the server builder implements it and writes it into apps/lara-server/CONTRACT.md word for word; the page builder codes against it and falls back to the old one-stroke routes when it answers 404): POST /api/ops { page, ops: Op[] (at most 200, body at most 4 MiB) } where Op = { op: "add", stroke: linje stroke JSON v1 or v2 } | { op: "hide", id } | { op: "show", id }; answers 200 { results: [{ id, ok: true, already?: true } | { id, ok: false, error, message }] } in the same order; every op is idempotent by stroke id (an add of an id already stored with the same content is ok with already: true; with different content it is refused "conflict" and the stored one stays); one bad op never fails the batch; the whole batch is written to the change log in one append. GET /api/strokes?page=<id>&since=<cursor> -> { strokes, hidden: [ids], cursor } so a page can ask only for what is new; without since it answers everything as today plus cursor.

What follows adds to it; nothing above is taken back.

**The batch.** `POST /api/ops` takes POST only (405 `method` else), the page's Origin and JSON
as every write. Refused as a whole, and only then: 400 `bad-request` for a body that is not
JSON, not an object, a `page` that is not a page id, or `ops` not a list; 413 `too-large` for
more than 200 ops or a body over 4 MiB; 507 `full` when the write would pass the page or byte
cap (nothing of the batch is written). Else 200 with one result for each op, in order.

**One op's refusal** (`ok: false`; the others are still written): `bad-request` for an op that
is not an object, an `op` that is not one of the three, a stroke linje does not read (any
version but 1 or 2 too), or an id that is not 1 to 128 characters; `too-large` for a stroke whose
change-log entry would pass 256 KB (the log reads back none larger; the page splits it);
`ink-not-stored` for an add while the settings say `ink.keep: "never-store"` (hides and shows
still pass); `conflict` for an add whose id the page already holds with other content, or that
the same batch adds twice with other content (the first stays); and for any add, whatever its
content, of an id removed for good (a `stroke.purge` or a purged stub names it): it is never stored
again and never answered `already`, the same before and after compaction. The `id` of a result is the op's
stroke id, or `""` when the op has none that reads.

**Idempotent.** "The same content" is the stroke as linje writes it again, so the same stroke in
the other version or another key order is the same. Only an earlier add counts as holding a
stroke: a hide that came first (by sync) does not. A hide or show is always `ok: true` (a hide of
an id the page does not hold is kept, so an add that comes later by sync stays hidden).

**The change log.** The batch is one append (one write and one disk flush): each add a
`stroke.add` entry, and hides or shows that follow one another a single `stroke.hide` or
`stroke.show` entry with their ids, in the batch's order, all from device `mac-page`. An add the
page already holds writes nothing. A batch whose ops all wrote nothing appends nothing.

**Fast by design.** The batch is checked, appended once and answered; nothing else is read,
except the stored copy of an add the page already holds (to tell `already` from `conflict`),
and the settings, only when a settings entry came since they were last read. No model, no math
service, no search work. While the person writes the page calls nothing else.

**Since.** `cursor` is the change log's position (`"1.<n>"`) when the answer was made; the page
keeps the last one and sends it as `since`. With `since`: `strokes` are the visible strokes
whose add or last show came after it, oldest add first; `hidden` the ids whose last hide came
after it and that are hidden still. Without it: every visible stroke as before, and every hidden
id. A stroke may come again in a later answer (a hide and a show both after the cursor); the page
keeps one per id. A `since` that is not a cursor, or is past the log's end (a log that was
replaced), is 400 `bad-request`: the page asks again without it. Only the stroke entries the
answer holds are read from the file.

## Pages

- `GET /api/pages` → 200 `{ pages: PageSummary[], removed: RemovedPage[], purged: string[] }`, newest first; `purged` are the
  ids of the pages deleted for good (below), so a device can clear what it keeps of them. `PageSummary` is
  `{ id, title, created, updated, strokes }` (times in epoch ms, strokes = visible count); `RemovedPage` is a
  `PageSummary` with `removed`, when it was deleted (epoch ms), latest deleted first. The page shows every removed one
  under Recently deleted, at the foot of the Library's projects, newest first, a page of rows at a time: this server
  keeps a removed page's entries, so none is left out. The applet's own server answers the same (applet-api.ts).
- `POST /api/pages`, body `{ title?: string }` → 200 `{ page: PageSummary }`; 400 `bad-request`; 507 `full`.
- `POST /api/pages/<id>/rename`, body `{ title: string }` → 200 `{ page }`; 400 `bad-request`; 404 `not-found`.
- `POST /api/pages/<id>/remove`, no body (an empty body is taken; any body is not read) → 200 `{ ok: true }`; 404 `not-found`. Writes one `page.remove`
  entry with `upto` (below); the page leaves `pages` for `removed`, and its strokes stay in the log. The page
  sends this at once and offers Undo, which is a restore.
- `POST /api/pages/<id>/restore`, no body (an empty body is taken; any body is not read) → 200 `{ ok: true }`; 404 `not-found` when no removed page has the id;
  409 `page-purged` for a page deleted for good. Writes one `page.restore` entry.
- `POST /api/pages/<id>/purge`, no body (as remove) → 200 `{ ok: true }`; 409 `page-live` for a page that is not deleted
  (only a deleted page can be deleted for good); 409 `page-purged` when it was already; 404 `not-found`. Writes one
  `page.purge` entry (below). Decided in the log's write turn: a restore, or a device's unseen write, that landed first
  keeps the page, and the answer is `page-live`. A device asks the Mac by this route; it never writes one itself.
- `GET /api/pages/recoverable` → 200 `{ recoverable: [{ id, title, strokes, purged }] }`: the pages deleted for good that a
  safety copy still holds, and when each was purged. `POST /api/pages/<id>/recover`, no body → 200 `{ ok: true, page, title,
  strokes, talks }`, `page` the new page's id; 404 `not-found` for an id never deleted for good; 410 `gone` when no copy
  holds it any more. No screen offers either: they are for the tool below.
- `POST /api/projects/<id>/purge`, no body → 200 `{ v: 1, view }` (as GET /api/projects); 409 `project-live` for a
  project not deleted; 404 `not-found`. Writes one `project.purge` entry.
- `GET /api/pages/<id>/erased` → 200 `{ page, erased: [{ id, time, ids }] }`: the page's hides still standing from the
  last 30 days, newest first; `id` is the hide entry's, `ids` the strokes it hid that no later show brought back
  (≡ › More › Erased ink). An older hide is
  not listed, and its ink is still in the log: the Mac removes no undone or erased ink on its own, whatever Settings › Storage
  says. That holds in a converted section too: a stroke hidden when the section's kept original ink goes is left out of it,
  so Undo and this list still bring it back. It counts in the Erased ink figure, not in the kept original ink or its limit;
  shown again after the section's ink went, it is kept original ink again, with its whole time from that moment. It goes
  only with a page deleted for good.
- `POST /api/pages/<id>/show`, body `{ ids: string[] }` (1 to 10000) → 200 `{ shown: n }`; 400 `bad-request`; 409
  `page-removed`. Writes one `stroke.show` entry.

**Live or removed** (lara-delat page-life.ts), the same on the server and on every device, whatever order the
entries arrived in: of a page's `page.remove` and `page.restore` entries the last writer decides, by (time, device,
seq). A `page.remove` carries `upto`, `{ <device>: <seq> }`, the highest seq of each device's writes on the page the
remover held; a write on the page by another device with a higher seq (one the remover never saw) keeps the page
live, with that write. The remover's own later writes do not. A remove with no `upto` (written before it existed)
wins as before. Writes are the content kinds: strokes, rename, notes, readings, sections, regions, portals, neat
layers and agent turns; `canvas.view.set` is not one.

**A removed page takes no writes from this server.** Every write the server makes for the page (`/api/ops`, strokes,
regions, sections, text, a conversion, a rename, the agent) on a removed page is 409 `page-removed`, message "This page
was deleted. Restore it first: Library › Recently deleted." The agent is refused before any model is asked.
`/sync/push` is not refused: a device refuses such writes itself, and what it wrote unseen keeps the page.

**Deleted for good** (lara-delat purge.ts). A `page.purge` `{ v, page, upto }` ends a removed page; a `project.purge`
`{ v, project }` a removed project. Only the Mac writes them. Once the log holds one, every other entry of that page
(every entry whose payload names it, and the Library's preview and pin of it) or project (its `parm.project.*` and
`parm.pin.set` entries; a move is left) reads as its stub: kind `purged`, payload `{ v: 1, page }` or
`{ v: 1, project }`, the same id, device, seq and time. `/api/` and `/sync/pull` give the stubs at once. A page deleted
for good is in neither `pages` nor `removed`, nor is a page of which a device holds stubs alone. Anything for it from
this server (a write, a view, a restore, a preview) is 409 `page-purged` (`project-purged` for a project). A
`page.purge` or `project.purge` a device pushes, or a `purged` stub of what is not deleted, is not stored and not in
`have`, as a device's `stroke.purge` is not.

*A write that comes late is not shown, and the Mac keeps it for 30 days.* A device's late entry for the page pushed by
`/sync/push` is stored as its stub alone, and is in `have`; it brings nothing back. Before that its own line is added to
the day's `changes.jsonl.removed-<ms>` (below), and synced to the disk. A write refused with `page-purged` is kept the
same way first, except where the page was scrolled, its preview and other marks that are no writing; so is a pushed
`page.restore` (the `restore` route carries no writing, and leaves no line). When the copy cannot be written, the write
fails, and the device sends it again. `upto`, as in `page.remove`, is what the Mac held, so a device whose board holds writes
of its own past it (lara-delat `lostNotes`) tells the person once, in the Library. A browser learns it from the 409: it
hands all that waits for the page to the Mac (lara-sida purged-notes.ts `handOver`), and only when the Mac answered does
it clear its own store and say the same. While the Mac does not answer, it keeps everything and says nothing.

*What a device clears.* Its board turns what it holds of the owner into stubs (lara-delat `stubPurgedOwners`); a browser
drops the page's ink, unsent changes, cursor and view from its own store; and both drop what they kept of the page for
themselves: paper, turn, preview signature, waiting conversions, sections' choices and words as first read, "last
opened" (lara-sida purged-notes.ts). Sections' choices kept before the page was first opened with this version are not
known to be the page's, and stay. Not Lära's to clear: the log and pictures ro itself keeps on a paired device, and a
preview a browser holds in its cache (at most a year, by its hash alone).

*What goes on the Mac, and when.* The daily sweep runs 11 minutes after the server starts and every 24 hours after. The
first one after the purge writes the stubs into the log in place of the page's lines, whatever other copy is young; the
lines stay, for 30 days, in a safety copy beside the log: `changes.jsonl.before-<ms>`, the whole log as it was, or, while
such a copy is younger than 30 days, `changes.jsonl.removed-<ms>`, those lines alone. What is written to the page later is
added to one `removed-` copy a day. The pictures and previews only those lines named wait in `blobs/.before-<ms>` under the
same time; one that a live line names again (a copy of the note made on a device that was away) still reads, and is brought
back.

*When a copy goes.* `<ms>` is always 13 digits (copy-names.ts): a file or folder with any other name is not Lära's, and is
never read, counted or removed. A copy is removed only by the daily sweep, only when the time in its name **and** the
file's own modified time are both 30 days old, and only when an earlier sweep, 20 hours or more before, found the same
(`data/log/copies-due.json`). So a clock that is wrong for one sweep removes nothing, nor does a renamed or touched file. A
copy is named by the later of the clock and the newest time the Mac wrote in the log, so a clock that is behind makes none
look old. So with the server running, the page's bytes are out of the log within a day, and off the Mac about 33 days
after the purge (one day to the sweep, 30 of safety, one to the sweep that finds them due, one to the sweep that clears
them); what came late, 30 to 33 days after it came. While the server is stopped nothing goes. Clearing leaves no trace
Lära can read; it does not overwrite the disk's blocks, and a backup of the Mac made meanwhile (Time Machine) is not
Lära's to change.

*What was made from the page* is cleared with it (purge-derived.ts), after the purge, at the start and every day: its
vectors in every search index, and the note text copied beside an explainer made from it (the explainer stays). What was
asked of the tutor about it leaves the tutor at once and is set aside in the `removed-` copy, as `tutor.talk` lines the log
itself never holds, so it goes when the page's copy goes. The per-page file it was first imported from, `data/<page>.jsonl`,
goes only when the log holds strokes of that page which the import made from that very file (store.ts `importedFrom`: the
import gives each entry an id derived from the page and its line); any other file of such a name, and every
`ledger*.jsonl`, is left alone. What names no page stays: what the tutor remembers about the learner, and the reader's
corrections in `style.json`.

*Bringing one back by hand, within the 30 days.* On the Mac, with the server running:

    bun scripts/pages-recover.ts list-purged
    bun scripts/pages-recover.ts recover <page-id> [--dry-run]

The server reads the page's lines from the `before-` and `removed-` copies, late writes included, and writes them as a new
page (recover.ts), which syncs to every device like any other. The purge names the old id for ever, so the old page stays
gone. The strokes, what was erased, the sections and their results, the preview, the Library pin and the tutor's talks come
back, each at its own time, or at the time of the recovery when a device's clock had dated it later. The page lands in
Notes: its project, and links from other pages to the old id, do not come back. Run twice, it makes two pages. It brings back
pages; a project's lines are kept in the copies too, but no tool reads them back. With every server stopped, the
copies are plain JSON lines, the log's own form.

*The number of the notes' form* (lara-delat format.ts). A log with no mark is form 1; form 2 has `page.purge`,
`project.purge` and their stubs. The log carries the number as an entry `log.format` `{ v: 1, format }`, which the Mac writes
in the same write as the first purge; a device's own is not stored. It reaches every device by `/sync/pull`, as an entry,
because the bodies of `/sync/` belong to the host and have no room for another field. A client says the number it knows in
`Accept: application/json;lara-format=<n>` on its `/api/` calls, and every `/api/` answer carries the log's in `Lara-Format`.
- Whoever meets a **higher** number than it knows says "This Lära is older than your notes. Update it." and writes nothing but
  the pen's ink on its own device:
  the applet by the log it holds, at the open and after each sync round; a browser page by `Lara-Format`, on every answer;
  this server by the log (409 `older` to every write, no sweep, no compaction, reads as before; 409 to `/sync/push`). In a
  browser what is written meanwhile waits in the page's store, and goes when the page is a newer one. Inside ro the log is the
  only place to keep it: a plain `stroke.add`, `stroke.hide` or `stroke.show` is appended whatever the number, and syncs as
  any entry does; any other change, and an agent's turn whole, is refused with those words. So every later form must take
  these three from an older Lära.
- A client that says a number **lower** than the log's is answered 409 `older` for every `/api/` write.
- A client that says **none** is a Lära from before the numbers. Its writes to other pages are taken. Any write or
  `restore` of a page deleted for good is 409 `older` with "This note was deleted for good. What was just sent is not shown;
  your Mac keeps it for 30 days. This Lära is older than your notes. Update it.", kept in the `removed-` copy as above. In
  `/sync/push` a device's number is the one its page last said (`data/device-formats.json`): for one that never said any, a
  push with late writes for such a page is answered 409 once with those words, its lines kept; when the host sends the same
  entries again they are taken, as stubs, so the device's other notes go on syncing.

*An older Lära on the Mac after a purge is not supported.* A server from before form 2 does not know these kinds: it lists a
page deleted for good as a live, empty one, lets it be restored, and takes writes to it. Do not roll the Mac back past form 2
once anything was deleted for good. If it happened: stop that server, change nothing by hand in `data/log`, and start the
newer Lära again. The purge is still in the log, so the page is gone again, a restore made meanwhile counts for nothing,
and what was written to it meanwhile, being in the log, goes to a copy at the next sweep: `list-purged` and `recover` bring
all of it back as a new page.

*Who may.* A paired device is trusted to delete for good: the Mac takes a signed `remove` and then `purge` of any page
with no wait between them. The page's only way to it is the question in the Library's Recently deleted, which no double
tap can answer (lara-sida tap-settle.ts).

**Hides and shows** of a stroke: the last writer by (time, device, seq) decides, on the server (`GET /api/strokes`,
the counts) and on every device alike.

## Config

- `GET /api/config` → 200 `{ reader, math, limits, embeddings }`:
  - `reader`: `{ ready: true, kind, model, providers, perRead }` or `{ ready: false, kind, why }`. `perRead` is what
    one typical read costs, said before converting: `{ kind: "list", usd }` from the price table at a typical read's
    size (model-prices.ts TYPICAL_READ), `{ kind: "subscription" }` on Claude Code, or `{ kind: "unknown" }`. `kind` is
    `"openrouter"` or `"claude-code"`, the reader the server was started with (`--reader`).
  - `math`: `{ ready: true }` only when FUNDERA_SECRET is set and the math service's
    `GET /health` answered 200 within the last 30 seconds; else `{ ready: false, why }`. When the
    service says how Lean stands (its `lean.warm`), `lean` is `"warming"`, `"ready"` or `"failed"`,
    and while it warms `leanNote` is `"Lean is warming up"` (the service loads Mathlib once at start).
  - `limits`: `{ maxUsdPerDay, spentUsdToday }`.
  - `embeddings` (search by meaning): `{ ready: true, on, model, via, providers, dimensions, limits:
    { maxUsdPerDay, spentUsdToday, price }, indexed: { notes, concepts, pictures, updating } }` or
    `{ ready: false, on, why }`. `on` is the person's switch (`PUT /api/search/meaning`). `via` is
    `"openrouter"` or `"openai"`; `dimensions` is the size asked for, or `null`. `price` says where
    today's cost comes from: `"reported"` (the replies' `usage.cost`), `"from-settings"` (the owner's
    `--embed-usd-per-million`), `"not-known"` (a reply named no cost and no price is set; every
    further call today is refused), or `"not-yet"` (no call today). `pictures` is `"sent"`,
    `"left-out"` (the service refused pictures; notes are embedded by text and a caption) or
    `"none"`. `why` names settings; a page shows it only under "For setting up". No key is ever in it.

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

No GET answer carries a problem's answer value, hints or solution. Every problem the server sends,
in the graph, in a merge record or in an explanation, goes through one function, `publicProblem`,
which keeps `{ id, statement, concepts, difficulty, answer: { kind, options? }, hintCount, span?,
redistributable? }`. Hints and the solution come only one at a time, by the POST routes below.

- `GET /api/graph` → 200 `{ graph, mastered: string[] }`; `graph` is karta's Graph JSON with every
  problem made public (`problems[]` and each `merges[].problems[]`), or an empty graph when none
  is stored; `mastered` is in graph order.
- `PUT /api/graph`, body `{ graph }` (the full graph, answers and all) → 200 `{ graph, mastered }`,
  the graph made public as in GET, once karta's shape reader and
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
  since they can show the right line; an answer that does not read is 503 `no-math`. No body the
  service sends for check-steps is ever passed on: a 400, 413 or 422 from it is 422 `bad-steps`
  ("the math service could not read these steps"), any other status but 200 is 503 `no-math`
  ("the math service could not check these steps").

The general operations (simplify, solve, factor, expand, diff, integrate, limit, series and
evaluate) are a calculator the learner may use, and they stay open from the page's origin. So
`/api/math/solve` can solve the very equation a problem asks about, and the server does not stop
that: a wall here would be one the learner can walk around with any other calculator. Hiding the
calculator while a problem check is the point is a tutor rule, and it belongs in the page, which
knows when the learner is working a problem.

## The hand (handstil)

The person's hand is `data/hand.json` and the trainer progress `data/hand-progress.json`, each
replaced whole and atomically; the text kept is the text sent. The progress is kept and sent
apart from the hand, in handstil's `splitProgress` form: the trainer progress with no `hand`
key, so the hand is stored once. Every save is checked by handstil itself: the hand by
`validateHand`, the progress by joining it with that hand (`joinProgress`) and reading the
result with `loadTrainer` (both from `handstil/trainer`), so the server keeps nothing the
trainer could not load once joined with the hand. A hand is at most 4 MiB as JSON and the
progress, which holds every sample, at most 8 MiB. Every save is also a
change-log entry of kind `hand.save` (see lara-delat), payload `{ v: 1, hand: <sha256>,
handBytes, progress?: <sha256>, progressBytes?, meta?: { seen } }`, aimed at the target `hand`,
the bytes kept in the blob store under that sha256, so a paired device can fetch them by
`/sync/blob/<sha256>`.

- `GET /api/hand` → 200 `{ hand: Hand | null, progress: object | null }`, `progress` apart from
  the hand (no `hand` key; a file kept whole by an earlier build is answered with its inner hand
  taken out). The page joins them with handstil's `joinProgress`. 500 `store` when a stored
  file does not read.
- `PUT /api/hand`, body `{ hand, progress? }` → 200 `{ ok: true }`. `progress` is the trainer
  progress apart from the hand (what handstil's `splitProgress` gives as `progress`, sent as
  an object); progress sent whole, with a `hand` inside, is accepted too and that inner hand is
  dropped: the `hand` beside it is the one saved. Without `progress` the stored progress stays. 422 `bad-hand` with handstil's own message (such as `handstil: version: this
  build reads versions 1 and 2`); 413 `too-large` (`the hand is larger than 4 MiB`, `the progress is
  larger than 8 MiB`, or the body over its limit); 400 `bad-request`; 507 `full`.
- `POST /api/hand/trace`, body `{ image: { mediaType, data: base64 }, expect?: string }`. The
  picture must be PNG, JPEG or WebP (`image/png`, `image/jpeg`, `image/webp`); its size in pixels
  is read from its own header. `expect`: the characters on the image, in order, at most 400.
  → 200 `{ samples, left }`:
  - `samples`: handstil's `TracedSample[]`, one per letter it could clean, in reading order:
    `{ index, char, sample: { strokes, baseline, xHeight } }`. `index` is the letter's place in
    the traced list (from 0); `sample` is a trainer sample (handstil's `TrainerSample`) in the
    units of the trainer's guide box, 320 tall: `strokes` are linje strokes (`{ meta, samples:
    [{ x, y, t, pressure }] }`), `baseline` the baseline's y and `xHeight` the x-height, both in
    those units. The page gives it to the trainer as it is, as `{ type: "add", sample }`.
  - `left`: the letters handstil's `fromTraced` left out, `[{ index, char, problem }]`, `problem`
    its reason in plain words (such as `Letter 3: its lines break into more than 32 strokes.`).
  The model traces each character as `{ char, line, box, paths }` in fractions of the image; the
  reply is checked here (at most 200 characters, 8 polylines a character, 120 points a polyline,
  12,000 points in all; points kept inside the image, repeats dropped; one repair round; a reply
  that still differs from `expect` after the repair is kept), then `fromTraced` drops near
  repeats, splits a path at a jump, smooths it, measures the baseline and x-height per line from
  the letters' kinds and the stored hand's metrics (handstil's defaults without a stored hand),
  and gives timing and pressure from its speed model. 400 `bad-request` (another type, not base64,
  or bytes that do not read as the type sent); 413 `too-large` (base64 over 6 MiB); 402 `limit`;
  502 `reader-failed`; 503 `no-reader`.
- `POST /api/hand/advise`, body `{ say: string, hand?: Hand }` (`say` 1 to 2000 characters) → 200
  `{ adjustments: [{ glyph?, setting, change: number, why }], explain }`. Each adjustment is
  handstil's Adjustment (`{ glyph?, setting, change }`, `change` in handstil's own meaning: added
  to a hand setting; a factor or an amount added for a glyph change, by the setting's kind) plus
  `why`, one sentence for the person. The hand described is the `hand` sent, when there is one
  (the page's hand, unsaved changes and all), else the stored hand. It is described by handstil's
  `describeHand` (settings, and per glyph its size, slant, spread, per-letter `variation` and
  `modes`, with the samples the stored progress holds; at most 16,000 characters), and the agent
  is offered every setting handstil's `applyAdjustments` accepts, read from handstil's
  `ADJUSTABLE_SETTINGS` with their ranges: the hand settings, the `jitter.*` amounts (`size`,
  `slant` and `baseline` among them), the `natural.*` amounts, and the glyph changes with every
  `variation.*` kind. The reply is checked by a dry run of `applyAdjustments` on that hand, each
  adjustment alone and the list together; nothing is applied. At most 12; `why` cut to 300
  characters, `explain` to 1500. The page applies only those the person accepts. 404 `no-hand`
  only when no hand was sent and none is stored; 422 `bad-hand` (the hand sent is refused by
  handstil, with its message); 413 `too-large`; 400 `bad-request`; 402 `limit`; 500 `store` (the
  stored hand does not read); 502 `reader-failed`; 503 `no-reader`.

Both agent calls use the reader's model and its daily cap, tagged `lara-hand-trace` and
`lara-hand-advise` in the ledger.

## Sections

A page is made of sections, in order. Each is one kind:

- `ink`: `{ strokeIds: string[], readingId? }`, strokes of the page and the reading that is their
  text, when they have been read;
- `text`: `{ blocks: SectionBlock[] }`, typed text and formulas;
- `explainer`: `{ style: "learn" | "atlas" | "walk" | "machine" | "wild", blocks: SectionBlock[] }`.

The text is the truth: a text or explainer section holds its text and LaTeX, an ink section's
text is its reading's, and all of it is searched (below). How a section is shown is `show`:
`{ as: "typed" | "hand", hand?: { clean, spelling, seed } }`. `as: "hand"` draws the text in the
person's own idealized hand (handstil): `clean` from 0 to 1 is how much of their sloppiness is
removed (0 keeps it all), `spelling` is `"as-written"` or `"corrected"`, and `seed` (a whole
number from 0 to 4294967295) fixes the jitter so the section looks the same each time. `hand`
may be kept while `as` is `"typed"`, so switching back keeps the person's choice. The server
draws nothing; the page does.

A `SectionBlock` is `{ kind: "text", text, highlights? }` or `{ kind: "math", latex, text?,
highlights? }` (a math block's `text` is an optional plain form beside its LaTeX). `highlights`
is `[{ from, to, mark }]`: a span of the block's `text` (a text block) or `latex` (a math block)
in UTF-16 code units, `from` inclusive and `to` exclusive, `0 <= from < to <= length`; `mark` is
a name of 1 to 32 of a-z, 0-9 and `-`, starting with a letter (such as `key`). Limits: 200
blocks, 20,000 characters a field, 200 highlights a block, 10,000 stroke ids, and one section's
entry at most 256 KiB.

A section as the server answers it: `{ id, page, order, kind, ink | text | explainer, show,
created, updated, implicit? }` (times epoch ms, as the writing device gave them). `id` is 1 to
128 of A-Z, a-z, 0-9, `.`, `_` and `-`, starting with a letter or digit; the server makes a
uuid when none is given. `order` is an order key: 1 to 128 base-62 digits (0-9, A-Z, a-z), not
ending in `0`, compared as plain strings. lara-delat's `orderBetween(before, after)` gives a key
between two (null for the start or the end), so a section goes in place without renumbering the
rest and two devices can insert on their own; two sections with one key sort by id.

**Old pages.** A page that has strokes and has never had a section entry is answered as one ink
section, `{ id: "all-ink", order: "V", kind: "ink", ink: { strokeIds: <every visible stroke> },
show: { as: "typed" }, implicit: true }`. Changing it, removing it, or adding a section to that
page first writes it down as a real section (with the strokes visible then), in the same write.
From then on the page has only its real sections: a stroke drawn later is in no section until the
page puts it in one with a `section.set` of the ink section's `strokeIds`.

- `GET /api/sections?page=<id>` → 200 `{ page, sections: Section[] }`, in order; 400 `bad-request`.
- `POST /api/sections`, body `{ page, section: { id?, order?, kind, ink | text | explainer, show? } }`
  → 200 `{ section }`. Without `order` it goes after the last section; without `show` it is
  `{ as: "typed" }`. 400 `bad-request` (a bad page or field, with the reason); 409 `exists` (the
  page has, or had, a section with this id: a removed id is not used again); 507 `full`.
- `POST /api/sections/<id>`, body `{ page, patch: { order?, show?, kind?, ink | text | explainer } }`
  → 200 `{ section }`. Each field given replaces the one before; the content is replaced whole;
  a section keeps its kind (`kind`, when given, must be its own). 400 `bad-request`; 404
  `not-found`; 507 `full`.
- `DELETE /api/sections/<id>?page=<id>` → 200 `{ removed: true }`; 404 `not-found`; 507 `full`.

Each write is one change-log entry from device `mac-page` (two when the implicit section is
written down first), aimed at `section:<page>/<id>`, so sections sync like strokes:

- `section.add`: `{ v: 1, page, section, order, kind, ink | text | explainer, show, meta? }`, the
  content under the key its kind names and no other;
- `section.set`: `{ v: 1, page, section, order?, show?, ink | text | explainer, meta? }`, at least
  one of them;
- `section.remove`: `{ v: 1, page, section, meta? }`.

A page's sections are its section entries folded in arrival order: an add makes a section once
(a second add of the id, even after a remove, is ignored); a set changes a live section (a
content of another kind is ignored); a remove ends it.

## The canvas

The contract the page builder and this server hold to, word for word as it was given:

THE CANVAS CONTRACT both the server builder and the page builder hold to (the server builder writes it into apps/lara-server/CONTRACT.md word for word and may only ADD to it; all bodies JSON; errors { error, message }; every write needs the page's Origin and Content-Type application/json):
- A canvas is a page id. Strokes stay as today (POST /api/strokes with linje stroke JSON v1 or v2, GET /api/strokes?page=); the page sends strokes already thinned.
- GET /api/canvas?page=<id> -> { page, regions: Region[], portals: Portal[], view?: { x, y, zoom } }.
- Region = { id, page, rect: { x, y, w, h } (canvas units), lasso?: [x, y][] , title?: string, state: "ink" | "converting" | "converted" | "failed", strokeIds: string[], image?: { blob: string (key), width, height }, result?: { kind: "text" | "latex" | "lean" | "graph" | "image", text?: string, latex?: string, lean?: { statement: string, checked: "yes" | "no" | "not-run", by?: string, errors?: string[] }, graph?: { nodes: [{ id, label }], edges: [{ from, to, label? }] }, note?: string, doubts?: [{ text, alternatives?: string[] }] }, error?: string, by?: "reader" | "person" (who made the converted result; kept by a later check, gone when the region goes back to ink), show?: "result" | "ink" | "both" | "hand" (how the person shows it, on every device; with none the result stands in place of the ink), progress?: string (only while converting: one line for the person, as "The reading service is busy. Trying again…"), model?: string (the model that read it, a fallback model when the first was busy), via?: string (who served that reading, as the provider named it), cost?: number (what the reading cost in US dollars, the repair round counted, only when every call reported it), created, changed }.
- PUT /api/canvas/region { page, region: { id, rect, lasso?, title?, strokeIds, show? } } -> { region } (create or change shape; state untouched; a PUT without show keeps the show kept before). DELETE /api/canvas/region/<id>?page= -> { ok: true }.
- POST /api/canvas/region/<id>/convert { page, want: "text" | "latex" | "lean" | "graph" | "image" | "auto", png: string (base64 of a PNG, at most 6 MiB decoded), width, height } -> 202 { region } with state "converting"; the server stores the PNG as a blob, asks the reader model with that picture, and sets state "converted" with result, or "failed" with error; the page polls GET /api/canvas?page=. "image" keeps the PNG as the result with no model call. "lean" first reads LaTeX then asks the math service for a checked statement when it is ready, else checked "not-run". 503 { error: "no-reader" } when no reader is configured.
- POST /api/canvas/region/<id>/result { page, result } -> { region } (the person corrects the result by hand).
- GET /api/blob/<key> -> the PNG bytes (image/png), only keys the canvas stored.
- Portal = { id, page, from: { x, y, region?: string }, to: { page, x, y, region?: string }, label?: string, by: "person" | "agent", created }. PUT /api/canvas/portal { page, portal } -> { portal }. DELETE /api/canvas/portal/<id>?page= -> { ok: true }.
- PUT /api/canvas/view { page, view: { x, y, zoom } } -> { ok: true } (remembered per page).
- GET /api/search?q=&mode=words|meaning|both -> { hits: [{ page, section?: string, region?: string, snippet, score, by: "words" | "meaning" | "both" }], meaning: "on" | "off" } (regions' result text is searched too; "meaning" is off unless an embedder is configured).
- Settings: GET /api/settings -> { ink: { keep: "keep" | "drop-after-convert" | "never-store", level: "least" | "default" | "full" }, chrome: { mode: "zen" | "standard", corner: "tl" | "tr" | "bl" | "br" } }; PUT /api/settings { patch } -> the settings. Default keep "keep", level "default", mode "zen", corner "tr". With "drop-after-convert" the server removes a region's strokes when its state becomes converted; with "never-store" it refuses POST /api/strokes with 409 { error: "ink-not-stored" } and the page keeps ink in memory only.

What follows adds to it; nothing above is taken back.

**The portal write.** The body of `PUT /api/canvas/portal` is `{ page, portal: { id, from: { x, y,
region? }, to: { page, x, y, region? }, label?, by } }`: `portal` holds exactly those keys. The
portal's `page` is the body's `page`, and `created` is set by the server; a `portal` that
carries `page` or `created` (or any other key) is refused 400 `bad-request`. The answer is the
whole Portal, with `page` and `created`.

**Origin on writes.** As for every write to `/api/` (see "Writes to /api/"): a write with no
`Origin` header is accepted, since programs that are not browsers (the CLI, an agent, curl) send
none; a write whose `Origin` is not this server's own (`<scheme>://<Host>`) is refused 403
`origin`. The contract's "every write needs the page's Origin" means no other site's Origin.

**Paths and methods.** `/api/canvas`: GET. `/api/canvas/region`, `/api/canvas/portal`,
`/api/canvas/view`: PUT. `/api/canvas/region/<id>` and `/api/canvas/portal/<id>`: DELETE.
`/api/canvas/region/<id>/convert`, `.../result`, `.../check-steps` and `.../check-lean`: POST. `/api/blob/<key>`: GET.
`/api/settings`: GET and PUT. Any other method is 405 `method`; another path under
`/api/canvas/` is 404 `not-found`. A DELETE has no body and, as everywhere on this server, needs
the page's Origin but no JSON type.

**Ids and limits** (lara-delat's `canvas.ts`, the same readers for what the page sends and for
what sync brings). A region or portal id is a section id: 1 to 128 of A-Z, a-z, 0-9, `.`, `_`
and `-`, starting with a letter or digit (it is in URLs). Coordinates are finite and within
1e9; `w` and `h` not below 0; `zoom` from 0.001 to 1000. `lasso`: 3 to 4096 `[x, y]` points.
`title` at most 200 characters; `strokeIds` at most 10,000 ids of 1 to 128 characters. A result:
`text`, `latex` and `lean.statement` at most 20,000 characters each; `lean.errors` at most 20 of
2,000; `lean.by` at most 200; a graph at most 200 nodes (ids 1 to 64 characters, each once) and
400 edges, every edge joining two of its nodes, labels at most 200; `note` at most 2,000;
`doubts` at most 20, each text and alternative at most 500, at most 5 alternatives. The field
the result's kind names must be there (`text` for text, `latex` for latex, `lean` for lean,
`graph` for graph); `image` needs none, its picture is the region's `image`. Besides the fields of the
contract's Region, a result may carry `steps` (see "Check my steps"). No other key is
taken. A write whose change-log entry would pass 256 KB (lara-delat's cap for one entry; the log
reads back none larger) is 400 `bad-request`; a conversion answer that large fails with `the
reader's answer is too large to keep; mark a smaller region`. A refusal is 400 `bad-request`
with the reason.

**Regions.** A region is made in state `ink`. PUT changes only its shape; its state, picture and
result stay. A removed region id is not used again: a PUT with it is 409 `removed` (two devices
can then never bring a removed region back by a late write). Regions and portals are listed by
the time they were made, then id. `created` and `changed` are epoch ms as the writing device
gave them; `changed` moves on every shape or state change.

**States.** `converting` keeps the last result (and its search text) until the new one comes;
`converted` replaces the result and clears `error`; `failed` sets `error` and keeps the last
result. A result the person sets by hand while a conversion runs stands: the conversion's answer
is then dropped.

**Convert.** The order of the checks: the body (400 `bad-request`: not an object, no page id,
`want` not one of the six), the region (404 `not-found`), the reader (503 `no-reader`, for every
`want` but `image`), the PNG (400 `bad-request`: not base64, not a PNG by its own bytes (the
signature, an IHDR chunk first with valid bit depth and colour type, then every chunk walked in
order, each whole inside the bytes, with a type of four ASCII letters and a correct CRC, no second
IHDR, up to an empty IEND chunk with nothing after it), or `width` and `height` not the PNG's own; 413 `too-large`: over 6 MiB decoded,
a side over 8192 pixels, or over 16,777,216 pixels in all), then one job per region: 409 `busy`
while one runs for it. Then the PNG is stored as a blob under its sha256 (507 `full` at the byte
cap) and the region set `converting` with `image: { blob, width, height }`; the job runs in the
background. The reader is the one the server was started with (`--reader`, see "The reader"),
under the same daily cap and ledger, tagged `lara-canvas-convert`. The model is sent the picture
and a task that asks for exactly the wanted kind (`auto`: it chooses among text, latex and graph
and says which in `kind`), with a JSON schema; the reply is checked (the kind, the kind's field
not empty, the limits above) with one repair round. The picture's writing is named as notes, not
instructions. Failures, as `error`, in plain words and never quoting the model:
`converting this would pass the spending cap for today`, `the reader's answer did not have the
asked shape; convert again`, `the reader could not read this; convert again`, `the conversion
stopped on the server; convert again`, `the conversion took longer than <n> seconds and was stopped;
convert again`. A graph edge whose `from` or `to` is not one of the reply's node ids is dropped
(as the page drops it when it draws), not a failure.

**Time limit and queue.** Each conversion that calls the model runs under a time limit,
`--convert-timeout <seconds>` (1 to 3600, default 120): when it passes, the model call is
aborted and the region is set `failed` with `the conversion took longer than <n> seconds and was
stopped; convert again`. At most 2 conversions call the model at once, across all regions and
pages; the rest wait in order, their regions still `converting`, and start as one ends. `image`
needs no model call and never waits. The page stops polling once no region is `converting`.

A server that stops while a region converts marks it
`failed` at its next start: `the server restarted before this conversion finished; convert
again`. Nothing of a job survives a restart.

**Lean.** For `want: "lean"` the model gives LaTeX (`latex`) and one Lean 4 statement (a header
without a proof). The server then calls the math service through the same door as `/api/math/`
(the same FUNDERA_SECRET, the same loopback address rule, a 120 s limit): when the service is not
ready, nothing is called. With no statement from the model it first asks `/lean/skeleton`
(`{ latex, kind: "claim" }`) for one built by rule. A statement holding `#`, `:=` or a word
such as `include_str`, `set_option`, `import`, `axiom`, `macro` or `IO` is not sent. Then
`/lean/check-statement` (`{ lean, truth: true }`): `elaborates: true` is `checked: "yes"` (Lean reads the
statement; reading is not truth), `false` with at least one error is `checked: "no"` with Lean's
errors as `"line <n>: <message>"`; `by` is `"Lean, through the math service (/lean/check-statement)"`.
Every other outcome (no service, no statement, a refused statement, any status but 200, an answer
that does not read, `timed_out: true` — the service's own Lean limit, 60 s by default, which the
first check after it starts can pass while Mathlib loads — and `false` with no error) is
`checked: "not-run"`, with the reason added to `note`. With `checked: "yes"` the service has also tried to decide the statement
(fundera's truth attempt: a fixed list of tactics, each under its own heartbeat cap, proves the
statement as stated, and for a closed statement with no binders before its colon also its negation;
a proof counts only with Lean's three standard axioms). Its verdict is kept as
`lean.truth`: `{ verdict: "proved" | "refuted", tactic }` or `{ verdict: "unknown" }` (no tactic
closed either, Lean ran past its limit, or it was busy); a service that sent no truth leaves
`truth` out. `truth` goes only with `checked: "yes"`. The page says each state in words, and
never more than Lean established: "Lean proved this." (proved); "Lean shows this is false."
(refuted); "Lean can read this statement. It could not decide whether it is true." (unknown);
"Lean can read this statement. It has not checked whether it is true." (no truth); Lean found N
errors (listed under More); not checked, and why. More names the tactic ("Lean proved it with the
tactic norm_num, one of a short fixed list it tries on every statement."). A reading made on a
device away from the Mac is kept `not-run` with the note "Lean did not check this yet: when the
Mac is back, Lean reads it there and tries to decide whether it is true."; the Mac checks it then. The statement kept is the one
sent, never the service's printed form.

**Check again (Lean).** `POST /api/canvas/region/<id>/check-lean` `{ page }` → 200 `{ region }`.
Only the Lean check runs again, on the statement the converted Lean region holds; the reading
(LaTeX, statement, the reader's note) stays and no model is called. The verdict and the Lean part
of `note` are replaced (one Lean note, never two). 404 `not-found` for no region; 409 `no-lean`
when the region is not `converted` or holds no Lean statement; 409 `busy` while a conversion or
another check holds the region, or when the result changed during the check (nothing is kept
then). The page offers it as the card's one primary action, "Check again", when the statement was
`checked: "not-run"`, or `checked: "yes"` with no truth or truth `unknown`. Inside ro the call goes to the Mac after a sync round; when the Mac
does not answer the page says one line that it needs the Mac.

**Pictures.** `GET /api/blob/<key>` answers only a sha256 key that some region's `image` names
(on any page, now or before), and only when the stored bytes still read as a PNG; else 404
`not-found`. The answer is `image/png` with `X-Content-Type-Options: nosniff`,
`Content-Security-Policy: default-src 'none'; sandbox`, `Content-Disposition: inline` and
`Cache-Control: no-store`. The blob is in the same store as synced blobs (`data/blobs/`), so a
paired device fetches it by `/sync/blob/<sha256>`.

**Result by hand.** `POST /api/canvas/region/<id>/result` sets `converted` with the result,
`by: "person"` in the entry; 400 `bad-request` for a result that does not read, or kind `image`
on a region with no picture; 404 `not-found`. The body may carry `entry`, a lower-case uuid: the
state entry is kept under that id, and not again when the log holds it already. A device inside
ro writes the same change to its own log under that id (it reaches the server by sync too),
so the change is kept once whichever way arrives first.

The body may also carry `reason: "misread" | "my-change"` ("the reader erred" | "the work
changed"); any other value is 400 `bad-request`. When the region had a result and the new one
changes its `text` or `latex`, the server keeps a `reading.correct` entry (`{ v: 1, page,
reading: <region id>, blocks, reason, meta? }`, target `reading:<page>/<region id>`) whose
blocks are the new result as one block (its `latex` as a `math` block, else its `text` as a
`text` block), as `POST /api/readings/<id>/correct` does; a `misread` also teaches the style
sheet (blicka's learnFrom, the old result as the reading). These entries have no `reading.add`,
so `GET /api/readings` does not list them. Without `reason` (a page built before) nothing is
kept or taught. A result whose `latex` differs from the stored one loses its `steps`.

**Check my steps.** `POST /api/canvas/region/<id>/check-steps` `{ page }` → 200 `{ pairs: [{
from, to, verdict }], lines: string[], region }`. The region's LaTeX result is split into lines
by lara-delat's `stepLines` (the written lines of `latex-lines.ts`: a `\\`, a `\newline` or a
plain newline between lines is a line break, at the top level and inside an aligned or similar
environment, which is opened; a matrix, cases or array environment and anything in braces stay
whole; `&` dropped, a row that starts with a relation given the left side of the line above; the
page draws the same lines stacked), kept to the notebook's
rule (two or more lines), and sent to the math service as `/api/math/check-steps` sends it, with
the same answers: only each pair's verdict, never a reason or a counterexample; 422 `bad-steps`,
503 `no-math` as there. The pairs are kept on the region as `result.steps` (at most 200, each
`{ from, to, verdict }`, `verdict` 1 to 32 of a-z and -), so they show after a reload. 404
`not-found` for no region; 409 `no-latex` when the region is not `converted`, has no LaTeX, or
it has fewer than two lines; 409 `busy` while a conversion runs for the region, or when its
result changed during the check (nothing is kept then). The check holds the region's job slot,
so a conversion asked for meanwhile is 409 `busy`.

**Settings.** `PUT /api/settings` with `{ patch: { ink?: { keep?, level? }, chrome?: { mode?,
corner? }, models?, paper?, speech? } }`, at least one setting; each given replaces that one. 400 `bad-request` otherwise.
`ink.level` and `chrome` are kept for the page; the server acts on `ink.keep` only. `models` is "Models" below.
`paper` is the paper new pages start on, for every device: `{ colour: "auto" | "white" | "cream" | "grey" | "dark" |
"black", style: "plain" | "dots" | "lines" | "grid" }`, or null to forget it; a device that keeps its own ("Only on
this device") keeps it in its own storage and never sends it. `speech` is Settings › Speech, whole (tal's settings
shape, a JSON object of at most 4096 characters), or null; the Mac writes it when they are kept ("Speech").
"Removes a region's strokes" is a `stroke.hide` of the region's `strokeIds` in the same write as
the converted state, for a result from the reader or by hand: the strokes leave the page and
sync, but the change log is append-only, so their bytes stay in `data/log/changes.jsonl`.
`never-store` refuses new strokes only; strokes stored before stay.

**The change log.** Every canvas write is one entry from device `mac-page` (a converted state
with drop-after-convert is two: the state and the hide), so the canvas syncs like strokes. The
kinds (lara-delat, each payload `v: 1` with optional `meta.seen`):
- `canvas.region.set`: `{ v, page, region: { id, rect, lasso?, title?, strokeIds } }`, target `region:<page>/<id>`;
- `canvas.region.remove`: `{ v, page, region: <id> }`, the same target;
- `canvas.region.state`: `{ v, page, region: <id>, state, want?, image?, result?, error?, by?: "reader" | "person", model?, via?, cost?, base? }` (model, via and cost only with by "reader"; via 1 to 64 characters, cost 0 to 10 US dollars),
  the same target; `converting` carries `image`, `converted` `result`, `failed` `error`, and no
  state carries a field of another (`ink` carries none); `base` (with `converted` only, at most 16 entry ids)
  names the results this one replaces, the ones its writer had seen;
- `canvas.portal.set`: `{ v, page, portal: { id, from, to, label?, by } }`, target `portal:<page>/<id>`;
- `canvas.portal.remove`: `{ v, page, portal: <id> }`, the same target;
- `canvas.view.set`: `{ v, page, view: { x, y, zoom } }`, target `view:<page>`;
- `settings.set`: `{ v, patch }`, target `settings` (no page).
A page's canvas is its entries folded in arrival order; the settings are every `settings.set`
folded over the defaults. An entry that does not read is skipped, the rest still apply.

**Two devices, one change.** A converted result and a `page.rename` (which takes `base?` too) name,
as `base`, the versions they replace: a writer names every version it has seen (the Mac every one it
holds; a device the ones in its log). A version no later write names stays. Two or more such
versions are a conflict: nothing is lost, the later one shows, and the region carries
`conflict: { versions: [{ id, result, by?, device, time }] }` (a page summary `conflict: { versions:
[{ id, title, device, time }] }`), oldest first. Choosing one is one ordinary write of that version,
which names them all and so ends it. A write with no `base` (an older writer) replaces every version,
as before. Strokes never conflict: adds and hides only add up.

## Search

- `GET /api/search?q=<text>&mode=words|meaning|both` → 200 `{ hits: [{ page, section, reading?, region?, picture?, pictureLeftOut?, snippet, score, by }], concepts: [{ id, title, gist, score, by }], meaning: "on" | "off", fallback }`,
  best first, at most 50 hits and 5 concepts; 400 `bad-request` when `q` is over 200 characters or has no word, or
  `mode` is another word. `mode` is `both` when absent.
- `PUT /api/search/meaning` `{ on: true | false }` → 200 `{ on }`: the person's switch for search by
  meaning, kept in `data/search/switch.json`; off until set. 400 `bad-request` for any other body.

It searches every page: each text and explainer section's blocks (text and LaTeX), each
reading's text and LaTeX (its newest correction when it has one), and each canvas region's result
(its title, text, LaTeX, Lean statement, graph labels and note; a region keeps its last result
while it converts again, and that result is searched). A reading's hit has `reading` and the
`section` of the ink section whose `readingId` names it, else `"all-ink"` on a page with the
implicit section, else `null`. A region's hit has `region` and `section: null`, and, for a
region kept as a picture, `picture`, the blob key of that picture (`GET /api/blob/<key>`); a
region kept as a picture with no title or note is a document too (no word matches it; meaning
can). `by` says which search found
it: `"words"`, `"meaning"` or `"both"`. `concepts` are the course's concepts (title, aliases
and one-line gist, from `course-graph.json`); a page opens one at `/course.html#/concept/<id>`.

**What search holds** (search.ts, `searchContent`, the one rule for words and meaning alike;
text is the truth for search, and handwriting itself is never sent for it):
- a typed text or explainer section: its text;
- handwriting converted to text, LaTeX or Lean (a reading, or a region's result): the converted
  text only; the ink's picture the region keeps is never searched or sent;
- a region converted to a graph: its text form, the node and edge labels; never its picture;
- a region kept as a picture (result kind `image`, a diagram or a photo no model read): its
  picture, with its title and note as the caption; the only picture search by meaning sends;
- handwriting not converted yet (an ink section with no reading, a region with no result):
  nothing, until it is converted.

**Words.** Words are letters and digits (a LaTeX command such as `\frac` is the word `frac`),
case-folded with accents set aside. Every word of `q` (at most 16) must match a word of the text
exactly or as its start; each counts 2 exact or 1 prefix, plus 0.25 for each further match up to 4;
ties go by page, section, reading and region. `snippet` is plain text around the first match, at
most about 160 characters, with `…` where it is cut: the page puts it in as text, never as HTML,
since a reading's and a region's text is model output. Concepts are matched by karta's
`wordRank` over the same title, aliases and gist.

**Meaning.** `meaning` is `"on"` only when both hold: the server was started with `--embed
openrouter:<model>` (or `openai:<model>`) and its key (`OPENROUTER_API_KEY` or `OPENAI_API_KEY`,
read again at each call), and the person switched search by meaning on. Until then nothing is
sent anywhere: no index update and no query. With meaning off, every mode answers the word hits
(`by: "words"`). With it on:
- `words`: the word hits only, and nothing is sent anywhere.
- `meaning`: the vector hits only: the query is sent to the embedding service as text; `score`
  is the fused score of the vector ranking, `snippet` the start of the text.
- `both`: word and vector hits joined by reciprocal rank fusion (karta's `hybridRank`), a word
  hit never cut; `score` is the fused score. Concepts the same way.
A vector hit is kept only when its cosine is above 0 and within 0.15 of the best hit's, of any
kind (notes and concepts together).
`fallback` is `null`, or says why the answer is word hits alone though meaning was asked for:
`"not-ready"` (switched on, no embedder set up), `"building"` (nothing indexed yet),
`"unreachable"` (the service did not answer, or answered an error, after the tries below),
`"spent"` (today's cap, or a price not known) or `"failed"`.

**The embedder.** `--embed openrouter:<model>` names the model (`up` gives
`google/gemini-embedding-2`), `--embed-provider <slug>` (repeated) the providers allowed to serve
it, sent as `provider: { only: [...], allow_fallbacks: false }`, and `--embed-dimensions <n>` the
size asked for, sent as `dimensions` on every call (index and query); without it no
`dimensions` is sent. A request is `POST https://openrouter.ai/api/v1/embeddings` with `{ model,
input, encoding_format: "float", dimensions?, provider? }`, at most 32 inputs and 4,000,000
characters (a picture counts its base64 length). An input is the text, or for a region kept as a
picture `{ content: [{ type: "text", text }, { type: "image_url", image_url: { url:
"data:image/png;base64,..." } }] }`, one joint vector of both (its caption and the picture). A
picture over 1,500,000 bytes is not sent; the text and a caption go instead. When a call that holds pictures is refused with 400,
415 or 422 and the same call with captions in place of the pictures is taken, pictures are counted
as refused: that is kept in `state.json` beside the index, no picture is sent again for that model
and size, and those hits carry `pictureLeftOut: true`. A call that fails for a passing reason
(unreachable, or 408, 425, 429, 500, 502, 503, 504, 529) is tried twice more, after 1 s and 4 s.

**Spending.** Every embed call goes through uttag's `withEmbedLimits` with its own ledger
(`data/ledger-embed.jsonl`, today's entries only) and its own daily cap,
`--embed-max-usd-per-day` (0.5 by default), each try counted. A call costs what its reply's
`usage.cost` says; when the reply names no cost, the owner's price `--embed-usd-per-million`
(dollars per million input tokens) times the reply's `usage.prompt_tokens`; with neither, its
cost is not known and every further call that day is refused before it is sent. Before a call,
the cap is checked against an estimate from the owner's price (a text's characters as tokens, a
picture at most 1,500 tokens); with no price the estimate is 0. No price is ever guessed.

**The index.** karta's stored form in a folder per model and size,
`data/search/v1-<model>-<dimensions>/` (`/` in the model as `_`; `native` with no dimensions):
`vectors.json` (with `bodySha256`, the sha256 of the body, added; a header beside another body is
not used; an item may carry `pictureLeftOut: true`) and `vectors.bin`, each replaced whole (mode
0600). Another model or size is another folder, so its vectors are never mixed with these, and
an index there of another model or size, or one that does not read, is built again. Each item's
hash covers its text and its picture's key, so nothing is embedded twice: an unchanged item, or
the same content under another id, is not sent again. The index is brought up to date 5 s after
the last change (a section written or removed, a reading made or corrected, a region converted,
its result set by hand, or the region removed), at once when the switch is turned on, when the
course's concepts change, and once at start; one update at a time, never inside a request.
Turning the switch off stops an update between calls. What is sent: the text of every new or
changed note and concept (for handwriting, its converted text), the picture of each new region
kept as a picture, and each query. No picture of handwriting is sent, and handwriting not
converted yet sends nothing.

## Export

With `--no-export` both answer 403 `export-off`.

- `GET /api/export?page=<id>` → 200 one JSON document `{ v: 1, page: PageSummary, strokes, readings, sections, regions, portals, view?, settings }`
  (visible strokes; readings with their newest correction; sections in order, as GET
  /api/sections answers them, the implicit one included; `regions`, `portals` and `view` as
  GET /api/canvas answers them, a region's picture named by its blob key; `settings` as GET
  /api/settings answers them, the same in every document; `sections` and the canvas fields were
  added to version 1, and a reader that does not know them skips them), as an attachment
  `lara-<id>.json`;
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

**A purged stroke's stub.** Once the log gives back a purged stroke's bytes (compaction), its
`stroke.add` keeps its line, id, device and seq, its stroke `{"v":1,"id":<id>,"purged":true}`.
The one rule, wherever a stub is met: it is the purge of that stroke, carried in the add's place
(lara-delat `isPurgedStubAdd`). `/sync/pull` sends it as the log holds it, to a device that had not
seen the add; every fold (the Mac's index, a device's board, the agent's view, the page list's
counts, the erased list) treats it exactly as a `stroke.purge` of that id: gone for good, no later
add or show brings it back. `/sync/push` takes one without refusing the batch (and so does the applet's own check): a device
that compacted its own copy may send it again. Only the Mac removes ink for good: a pushed entry the log does not
hold yet that is a `stroke.purge`, a `log.format`, or a stub of a stroke no purge names, is not stored and not in `have`; the rest of
the batch is. A
device whose board held the whole stroke turns it into the stub when the purge arrives (lara-delat
`stubPurged`), so it keeps no bytes of it either.

**The number of the notes' form** ("Deleted for good" above): `/sync/push` is 409, as text, when the log is in a newer form
than this server knows, and once for late writes to a page deleted for good from a device whose Lära never said a number.

## Starting with the math service: `up`

`bun apps/lara-server/src/index.ts up [the usual flags] [--no-math]` starts the math service, then
the page server. It spawns `uv run python -m fundera --port <free loopback port>` in
`services/fundera` directly (an argument list, no shell), with a fresh random secret made in
memory and given only in the child's environment (`FUNDERA_SECRET`) and to the math door; it
never gives the child a port from 8790 to 8799 (the developer's own servers' range): the
free-port probe is asked again up to 10 times, then it serves without math. Every server flag,
`--behind-https` included, is passed through to the page server. With a folder `services/fundera/lean-project` it also sets
`FUNDERA_LEAN_PROJECT`. It waits up to 120 s for the child's `/health`. When the service or uv
is missing, the child ends early or is not healthy in time, it says so in one line and serves
without math. The handlers for SIGINT, SIGTERM and SIGHUP and the exit hook are in place before
the child is spawned, so a stop at any stage (the health wait, the server's start, or later)
stops the child (SIGTERM). `--no-math` starts no child.

The child's environment is built from nothing: `PATH`, `HOME`, `USER`, `LOGNAME`, `TMPDIR`,
`LANG`, `LANGUAGE`, `SSL_CERT_FILE`, `SSL_CERT_DIR`, every `LC_*`, `UV_*`, `ELAN_*` and `XDG_*`,
never a name with KEY, TOKEN, SECRET, PASSWORD, CREDENTIAL or AUTH in it, then `FUNDERA_SECRET` and
`FUNDERA_LEAN_PROJECT`. The reader's keys never reach it.

## The reader

`--reader openrouter` (the default) reads through OpenRouter with `OPENROUTER_API_KEY` and
`--read-model <OpenRouter model id>`, routed by `--provider`. `--reader claude-code [--read-model
haiku]` runs the `claude` program on PATH through uttag's `claudeCode`, in safe-mode isolation with
no tools, MCP servers or slash commands, on the program's own login; no key is read, and the model
is `haiku` when `--read-model` is not given. `--provider` does not go with it. Both are under the
same daily cap (`--max-usd-per-day`), each call counted at the cost the provider or the program
reports (claude's `total_cost_usd`), else at `--estimate-usd-per-call`. A canvas conversion is
one such call (two with the repair round), tagged `lara-canvas-convert`. The embedder for search
by meaning (`--embed`) is apart from the reader, with its own cap and its own switch (see "Search").

## The math service address

FUNDERA_URL (default `http://127.0.0.1:8791`) must be http on 127.0.0.1, localhost or [::1], or
the server does not start. With `--allow-remote-math` it may instead be any https address.

## Course and tutor

The course is what lara-bok's course pipeline wrote, read from the course folder
`<data>/course/` (`--data`, default `data`): `course.json` (the books it is built from),
`books/<id>.json` (one per book done), `course-graph.json` (karta's graph with the
curriculum's lessons and tours), `curriculum.json` and `games.json`. The server only reads
them, again on each request when they changed. It never writes there and never invents content.

**One content shape, many views.** Each answer below is compact JSON sent once. It holds
everything the views of that screen need, so a page switches view (list, cards, outline, map,
and so on, from its ≡ menu) by drawing the same data again, with no second request. Each
level holds the level below only as ids and titles: the course has tracks, a track has units
with concept titles and gists, a concept has its summary and deep parts. Start high, open on
request.

**Not built yet.** Every GET answers 200 with `ready` and `reason`. When `course-graph.json`
is absent, or does not read or check, `ready` is false, `reason` is `"The course is still
being built from your books"`, and every list is empty; a by-id route answers the same empty
shape (its object `null`), not 404. When the graph is there but `curriculum.json` is not,
`ready` is true, `tracks` is empty and `reason` is `"The course plan is still being made"`.
When ready and nothing is wrong, `reason` is `null`. Text from the course (titles, gists,
blocks) is model output: a page puts it in as text, never as HTML.

Shared pieces:
- `Mastery` = `{ state: "new" | "learning" | "mastered", strength, due }`: `strength` 0 to 1
  now (karta's scheduler over the stored reviews), `due` epoch ms of the next review or
  `null` for a concept never reviewed; mastered at strength 0.8 or more, as in "Study", unless
  its latest review was "again" (then `learning`).
- `BookRef` = `{ book, section, title }`: `book` the source id, `section` the chapter and
  section as one line (`"2 Limits / 2.1 One-sided limits"`, or the chapter alone, or `null`),
  `title` the book's title.
- `ProblemRef` = `{ id, title, done }`: `title` the start of the statement's text (at most
  80 characters, `…` where cut), `done` true once an answer to it was right.
- `Block` is karta's block (`text`, `list`, `table`, `steps`, `math`, `quote`, `scene`).

### Reading

- `GET /api/course` → 200 `{ v: 1, ready, reason, books: [{ id, title, built }], tracks: [{ id,
  group, name, units, concepts, mastered, progress }], waiting, today: { next, reviews }, games: [{ form,
  count, first }] }`. `waiting` counts the tracks of the plan with nothing in them yet (their
  books are not read), so a page says so in one line instead of listing empty tracks. `books` from `course.json` (`built` true when `books/<id>.json`
  exists); `group` is `relearn`, `new` or `fun`; `units` and `concepts` are counts,
  `mastered` the count mastered, `progress` 0 to 1 (mastered concepts, or for a fun track
  problems done, over all). A track with no units is left out. `today.next` is the one next
  thing or `null`: `{ kind: "review" | "concept" | "problem", id, title, track, unit, why }`
  (`why` one plain line, such as "Due for review" or "Next in Calculus 1"); the first due review
  wins; else, walking the tracks begun first and then the rest, each unit in order, its first
  concept not mastered, else its first problem not done. Without a plan, the first concept of
  karta's frontier. `today.reviews` = `[{ id, title, due }]`, concepts due
  now, soonest first, at most 20. `games` has one entry a kind of game a page can play, never one a
  game (a course may hold thousands): `count` how many, `first` the id of the first in the course's
  order; each game names the next of its kind (`GET /api/course/game/<id>`, `next`), so a page walks
  them one at a time and this answer stays small. Games are read only through lara-bok's `publicGame`, so no answer, wrong step or
  reason ever reaches the server's memory; a `spot-the-wrong-step` game is left out, since
  without its wrong step nothing here can check it.
- `GET /api/course/track/<id>` → 200 `{ v: 1, ready, reason, track }`, `track` = `{ id,
  group, name, progress, totals: { concepts, mastered, problems, done }, next, contest?, units: [{ id, title,
  concepts: [{ id, title, gist, mastery }], count, done, problems?: ProblemRef[], readings?: BookRef[],
  ties?, copyNote? }] }`, or `null` when not ready; 404 `not-found` for an unknown track when ready.
  `count`/`done` are the unit's problems and those done; `next` = `{ kind: "concept" | "problem", id, title }`
  is what Continue opens, or `null`; `contest` is true for a fun track holding olympiad problems. A unit's
  rows (`problems`, `readings`, `ties`, `copyNote`) are sent only while the answer stays under 24 KB of
  rows; past that the rest of the units come closed and their rows are read when one is opened. `copyNote`
  ("2 of 6 problems are in your copy.") is set only for a unit of one set's one year that misses problems.
  `concepts` is always sent: Walk, Map and Surprise read it.
- `GET /api/course/unit/<track>/<unit>` (each URI-encoded) → 200 `{ v: 1, ready, reason, unit: { problems,
  readings, ties?, copyNote? } }`, one closed unit's rows; 404 `not-found` for an unknown track or unit.
- A fun track also has `topics: [{ concept: { id, title }, topic, count,
  done, problems? }]` (its problems grouped by the concept they are tied to, most problems first;
  `topic` true for a concept of lara-bok's topic list) and `topicless: { count, done, problems? }`
  (its problems in no group), each id one the graph holds, no group empty. `problems` is sent only
  while the two together stay under 60 KB; past that each group is counts only and its problems are
  read when it is opened.
- `GET /api/course/topic/<track>/<concept>` (each URI-encoded) → 200 `{ v: 1, ready, reason,
  problems: ProblemRef[] }`, one topic group's problems; `GET /api/course/topic/<track>` the
  topicless ones. 404 `not-found` for a track with no topics or a concept with no group.
- `GET /api/course/concept/<id>` (the id URI-encoded) → 200 `{ v: 1, ready, reason, concept }`,
  `concept` = `{ id, title, kind, gist, summary, deep: Block[], books: BookRef[], needs:
  [{ id, title }], opens: [{ id, title }], problems: ProblemRef[], mastery, track }`: `gist`
  karta's one line, `summary` its short text, `deep` its ordered parts; `needs` the direct
  prerequisites, `opens` the concepts that directly need it; `track` = `{ id, unit }` of the
  first unit that teaches it, or `null`. 404 `not-found` when ready and no such concept.
- `GET /api/course/graph` → 200 `{ v: 1, ready, reason, nodes: [{ id, title, gist, state,
  track }], edges: [{ from, to, kind }] }`: every concept, `state` its mastery state, `track`
  the id of the first track teaching it or `null`; edges of kinds `prereq`, `uses`,
  `encompasses`, `example-of`, `next-step`, `contrasts` (never `same-as`), read "from
  kind to" as in karta.
- `GET /api/course/problem/<id>` → 200 `{ v: 1, ready, reason, problem }`, `problem` = `{ id,
  title, statement: Block[], concepts: [{ id, title }], difficulty, answer: { kind, options? },
  hintCount, book: BookRef | null, done, tries }`. No answer value, hint or solution (as
  `publicProblem` in "Study"). 404 `not-found` when ready and no such problem.
- `GET /api/course/game/<id>` → 200 `{ v: 1, ready, reason, game, next }`, the game as a page may see
  it: `what-does-this-need` `{ form, id, concept: { id, title }, options: [{ id, title }] }`;
  `match-statement-to-name` `{ form, id, statements: string[], names: string[] }` (two lists in
  a fixed shuffled order); `spot-the-wrong-step` `{ form, id, concept, claim, steps }`;
  `daily-puzzle` `{ form, id, day, problem: ProblemRef }`; `olympiad-of-the-week` `{ form, id,
  week, problem: ProblemRef, hintCount }`. No answer, wrong step, reason or hint is in it. 404
  `not-found` when ready and no such game (a `spot-the-wrong-step` game too). `next` is the id of the
  next game of the same form in the course's order, round to the first after the last; `null` when it
  is the only one of its form, or when not ready.

### Writing

Progress is kept in `<data>/course-progress.json` (`{ v: 1, reviews: { <concept>: [{ at,
grade, credit }] }, attempts: [{ at, problem, right }], hints: { <problem>: n } }`), replaced
whole and atomically; at most 8 MiB, else 507 `full`. The writes follow "Writes to /api/".

- `POST /api/course/answer` takes one of:
  - `{ problem, answer }`: graded as `POST /api/problem/<id>/check` grades (karta for a number
    or a choice, the math service's `/equal` for an expression; a proof or free answer is
    `cannot-check`). A right or wrong verdict is kept as an attempt and is a review of the
    problem's concepts (right: good, wrong: again).
  - `{ concept, grade: "again" | "hard" | "good" | "easy" }`: a review, credit flowing as in
    `POST /api/mastery`.
  - `{ game, answer }`: `what-does-this-need` an id list, right when it is exactly the
    options that are the concept's direct prerequisites in the graph; `match-statement-to-name` a
    list of `[statement index, name index]` pairs into the lists the page was sent, right when
    each statement is the one line of the concept with that name and no name is used twice.
    Graded from the graph, never from a stored answer. Not kept.

  → 200 `{ verdict: "right" | "wrong" | "cannot-check", why?, mastery: { <concept>: Mastery },
  done?, next }`: `mastery` for the concepts this touched; `done` for a problem; `next` the
  same as `today.next`. A game's `right`/`wrong` adds `checked: "rule"`. 400 `bad-request`; 404
  `not-found`; 409 `not-ready` when the course is not built.
- `POST /api/course/hint` `{ problem, n }` → 200 `{ n, hint: Block[], hintCount }`, the nth
  stored hint (from 0), one at a time; kept in `hints`. For an olympiad game, `{ game, n }`
  gives its nth hint (0 to 2) as `[{ kind: "text", text }]`. 404 `not-found` for no hint n.

### The tutor

- `GET /api/tutor[?concept=<id> | ?problem=<id> | ?unit=<id> | ?note=<page>[&section=<id>]]` → 200 `{ v: 1, on, reason, turns, today?, place? }`: whether the tutor can be asked, said
  before anything is asked, so a page shows no question box and no "Ask the tutor" while it is
  off. `reason` is `null` when on, else one plain sentence for a learner (never a setting's
  name): off, `"The tutor is not switched on yet"`; a tutor choice it cannot use,
  `"The tutor cannot start on your Mac just now"` (the why goes to the server's log); course not
  built, `"The course is still being built from your books"`. `turns` is the kept
  conversation **of the place asked** (none named: the questions asked about nothing in particular), oldest first, at most 20: `[{ question, about: { concept } | { problem } | { unit } | { note: { page, section? } } | null,
  blocks: TutorBlock[], hintLevel, gaveAnswer }]`, so leaving the page and coming back loses
  nothing. `place: { title }` names a concept or a unit asked about (a unit's title is the plan's, not the graph's). 400 for more than one place.
  `today` is a `Cost` of every call in today's tutor ledger, explainers included (see **Cost** below).
- `POST /api/tutor/ask` `{ question, concept? | problem? | unit? | note? }` (`question` 1 to 2000
  characters; at most one place: `concept` and `problem` ids of the course graph, `unit` an id of the plan's units, `note` `{ page, section?, text }` with `text` at most 4000 characters) → 200 `{ on:
  true, blocks: TutorBlock[], hintLevel, gaveAnswer, cost? }` or `{ on: false, reason }`. `cost` is a `Cost` of the tutor's
  own calls for this answer (see **Cost**).
  `TutorBlock` is lara-larare's (`text`, `math`, `concept` pointer `{ conceptId, text? }`,
  `section` pointer `{ source, chapter?, section?, text? }`, `hint` `{ level 1 to 3, text }`,
  `answer`, `next`, `check`, `unsure`, `remember`). On a problem the tutor gives hints
  before answers: the next hint level only, and the answer only when he asks for it plainly.
  Every pointer names a concept or a source of the course graph; one that does not is dropped.
- The tutor is on only when the server starts with `LARA_TUTOR` set, or a model is chosen for it in Settings ›
  Models (which wins). `LARA_TUTOR` (and `LARA_AGENT`) take the routes Models offers: `claude-code:opus`,
  `openrouter:<model id>` with `LARA_TUTOR_PROVIDERS` and its key, or `anthropic:<model id>` / `openai:<model id>` for a
  model listed in `src/direct-models.ts`, with its key (models-setup.ts `startChat`); anything else starts nothing. At
  most 50 calls a day over `data/ledger-tutor.jsonl`. Off, or a choice it cannot use, or the
  course not built: `{ on: false, reason }` with the reason `GET /api/tutor` gives. The body is checked first (400), and an id the
  course graph does not hold is 404 `not-found`. A model failure is 503 `tutor` with a plain
  message. One question is answered at a time. The conversation is kept in
  `data/tutor/session.json` (at most 120 turns over every place) and the tutor's notes in `data/tutor/me.notes.json`.
- **Cost.** The owner's rule is that cost is shown, and never guessed. `Cost` = `{ usd, calls, unknownCalls, kind }`,
  read from `data/ledger-tutor.jsonl` as the calls recorded it: `usd` the sum of the costs the calls reported (`null`
  when none reported one), `unknownCalls` the calls that reported none; refused calls are not counted and an estimate
  made before a call is never shown as its cost. One answer is the tutor route's calls (every tag but `explainer` and
  `explainer-repair`) between its start and end; one explainer is the explainer route's calls; each route answers one
  at a time. `kind` says what the number is: `"reported"`, the charge OpenRouter reported; `"list-price-subscription"`,
  the list price Claude Code reports (`total_cost_usd`) for a call on his subscription (safe-mode isolation), which is
  not billed per call. With no tutor ledger (the tutor off) no cost is sent. The page says it quietly, once, under the
  answer or the new explainer: "This cost about $0.04." (reported) or "This cost about $0.04 at list price, on your
  subscription."; "Its cost was not reported." when no call reported one; and on the Tutor page, behind the daily
  limit, "Today: 7 calls, about $0.31 at list price, on your subscription."
- **Places.** A question is asked at a place, and the server adds that place's own data to the context: a concept
  (its gist, short note, prerequisites, book sections), a problem (its statement; hints before answers), a unit (its
  title, its first four concepts as the focus and the rest named), or a note, a marked part of a notebook page (its
  page, its section and its converted text). The earlier turns sent with a question are those of the same place
  only, so one place's talk never leaks into another's. **The notebook's agent** plugs in here, with no other server
  change: its page sends `{ question, note: { page, section, text } }` with the marked section's converted text
  (what search holds of it, `searchContent`), reads back its turns with `GET /api/tutor?note=<page>&section=<id>` (the same place, by its
  page and section; its text is sent only with a question), and makes an explainer of the same note with `POST /api/explainers/make { note }`.

## Explainers

An explainer is one compact JSON document, `lara-explainer` version 1 (paj's `@hylla-io/paj/explainer`), written
by the tutor's model in one reply, checked, kept, and shown in two views of the same document (Watch, Read).

**The format.** `{ lara: "explainer", v: 1, title, concepts, gist, steps, newIdeas? }`: `title` at most 80
characters; `concepts` at most 6 ids of the course graph; `gist` one or two sentences, at most 280; `steps` 1 to 8,
each `{ idea, math?, say?, scene? }` (`idea` one idea in plain words, at most 300, inline LaTeX between dollar signs;
`math` one LaTeX formula; `say` 1 to 4 sentences spoken while it plays, the idea when absent; `scene` a picture);
`newIdeas` at most 5 `{ name, why? }`, ideas it uses that no concept is. A scene is one of ten kinds, each with
exactly its fields: `graph` (`x`, `y?`, 1 to 3 `curves` `{ fn, label? }`, up to 6 `points`, one `tangent`,
`secant` and `area`), `tangent`, `secant`, `area` (paj's derivative, limit and Riemann makers), `numberLine`,
`rewrite` (2 to 6 formulas, the change highlighted, a reason beside), `figure` (named points, segments, polygons,
circles), `nodes` (2 to 10 nodes and their edges), `vectors`, `unitCircle`. A formula to plot is LaTeX of `x` read by
kvot (arithmetic, powers, roots, `|x|`, sin cos tan ln exp, pi, e). The check refuses an unknown field anywhere, a
size past its bound, a control or format character, a doubled backslash, LaTeX that does not read, an odd count of
dollar signs, nesting past 7, text past 24,000 characters, and a picture its maker cannot draw (a point outside its
range), each at its path with a plain reason. No code, HTML or link is ever drawn.

**Making one.** `POST /api/explainers/make` `{ concept? | problem? | unit? | note?, question? }` (a place, a question
of 1 to 2000 characters, or both; any other field is 400) → 200 `{ on: true, explainer: Summary, placeKey, cost? }` (`cost` a `Cost` of this explainer's calls, see **Cost** under the tutor) or
`{ on: false, reason }` (the tutor's reasons: off, or the course not built). The tutor's model (the same model,
ledger and daily cap as the tutor, `data/ledger-tutor.jsonl`, tags `explainer` and `explainer-repair`) is asked once
with a six-line system prompt, the format, and the place's own data: a concept's gist, short note, prerequisites and
book sections; a problem's statement, never its answer, hints or solution; a unit's title and concepts; a note's
text; and the course concepts it may name (the place's, their neighbours, and those the question's words find, at
most 24). A reply that fails the check, or names a concept id the course does not hold, is sent back once with every
problem listed; a second failure is 422 `not-made` ("The explainer did not come out right this time. Try again, or
ask in other words.") and nothing is kept. A model failure is 503 `tutor`. One making at a time. 404 for a place the
course does not hold; 507 `full` past 500 kept. A new idea named as a concept's title or alias (any case,
punctuation and a leading "the" or "a" left out, singular or plural: "Spans" is the concept "span") is linked to
that concept, not listed as new, when it is made and again each time a kept one is read or listed (the file is not
rewritten); the rest stay `newIdeas` ("Not in your course yet"); no concept is ever made.

**Keeping.** One file each, `data/explainers/<id>.json` (mode 0600, written whole): `{ v: 1, id, madeAt, model, for:
{ place, question }, doc }`. A file that does not read or check is left out of every list.
- `GET /api/explainers[?concept=<id>]` → 200 `{ v: 1, on, reason, explainers: Summary[] }`, newest first, those
  explaining the concept when one is named. `Summary` = `{ id, title, gist, madeAt, steps, concepts: [{ id, title }] }`.
  `on` says whether a new one can be made now, so a page offers making only then.
- `GET /api/explainers/<id>` → 200 `{ v: 1, explainer: { ...record, concepts: [{ id, title }] } }`; 404.
- `DELETE /api/explainers/<id>` → 200 `{ deleted }`; 404. Origin is checked as for every write.
- `POST /api/explainers` `{ id: "device-…", madeAt, model, question, place: { concept | problem | unit } | null, doc }`: an
  explainer a device made with the Mac off, sent when the Mac is back (through ro, signed by the device). Checked
  as the Mac checks its own (paj's strict check, then its concepts against the course): 422 `not-made`. Kept by its id
  once: the same one again is 200 `{ kept, already: true }`; another under that id 409 `taken`; 400 for a field or id
  that does not read; 507 `full` as for making.
- `GET /api/explainers/graph` → 200 `{ v: 1, nodes: [{ id: "explainer:<id>", kind: "explainer", title }], edges: [{ from,
  to, kind: "explains" }] }`: each kept explainer as a node beside the course graph, an edge to each concept it explains.

**Search.** A kept explainer is a search document of its own kind (search.ts, `ExplainerSearchDoc`): its title, gist,
each step's idea, formula and words, and its new ideas. `GET /api/search` answers `explainers: [{ id, title, snippet,
score }]` beside the notes' hits and the concepts, at most 5, by the word rule; a page opens one at
`/paj.html#x/<id>`. Search by meaning does not index explainers yet. Making or deleting one tells search, as a
note's change does.

## Narration

Explainers' voice, in this server, over `<data>/rost/`: the same folder lara-rost's own pages use, so the chosen
voice (`voice.json`), the clip cache (`cache/`), the made narrations (`narrations/<id>/`), the ledger and the day's
cap are shared. The voice engine is lara-rost's, made at the first request that needs it. The key
(`OPENROUTER_API_KEY`, or `OPENAI_API_KEY` for OpenAI's voices) is read from the environment at each call and never
kept. Host and, for a write, Origin are checked as for `/api/`; a write must be JSON of at most 32,768 bytes. Until a
voice is chosen it is `openrouter:hexgrad/kokoro-82m:af_heart`. Refusals here are `{ error, message }`.

- `POST /api/explainer-voice` `{ sentences }` → 200, for the chosen voice and these sentences (a scene's captions, in
  order): `{ setUp: true, voice: { id, name }, narration, estimateUsd, where }` or `{ setUp: false, voice, message }`.
  `narration` is the newest made narration of exactly these sentences in this voice and speed whose scene file is
  still kept (`{ id, audio: { src, marks, duration }, clips: [{ sentence, text, file, seconds }] }`, the file names
  served under `/api/narration/clip/`), else `null`; a made one plays without the key. `estimateUsd` is what making
  it costs now (0 when made or free); `where` says in plain words where the captions go ("The captions are sent to
  OpenRouter, which passes them only to Together."). Without the key, `setUp` is false, `message` is "Voice is not
  set up on this computer yet.", and nothing is run or sent.
- `POST /api/explainer-voice/voices` `{ sentences }` → 200 `{ chosen, sampleText, rows: [{ voice, name, about, filter,
  sceneUsd, sampleUsd }], chips: [{ key, label, count }] }`: the voices that can be used now (a paid one only with its
  key), the chosen one first. `about` is one plain line with the price first; `filter` the chips a row answers to
  besides `all`; `sampleUsd` the price of a sample of `sampleText`, to confirm with. `chips` are lara-rost's
  (Recommended, at most five, then US English, UK English, Other, This Mac, All), counted over every row but the
  chosen one, and only those with a voice.
- `POST /api/explainer-voice/choose` `{ voice }` → 200 `{ voice: { id, name } }`, kept in `voice.json` (the speed
  kept as it was); 400 not a voice id, 404 no such voice, 409 `not-set-up` when its key is not set.
- lara-rost's narration API, as it is: `GET /api/voices`; `POST /api/narration/plan` `{ sentences, speed? }`;
  `POST /api/narration/sample` `{ voice, text, confirm: { estimateUsd } }` → `{ audio, seconds, fromCache,
  estimateUsd }`; `POST /api/narration/make` `{ voice, sentences, speed?, confirm: { estimateUsd } }` → 202 `{ id }`, or
  a refusal: 400 `missing-key`, 402 over the day's cap, 409 the estimate changed or was not confirmed; `GET
  /api/narration/<id>` → `{ state: "making" | "done" | "failed", total, progress, made? }`; `GET
  /api/narration/clip/<file>` → the audio, one byte range honoured (206), as iOS needs. `POST /api/prices/refresh` is
  off here (404). Its refusals are lara-rost's `{ error }`.

## Problem sets' text (course, read at view time)

A problem of a problem set (an olympiad or a puzzle collection) carries karta's `local` pointer: `{ set, key,
file, line, heading? }`, its set's source id, its key in the set ("1976#2", "#12"), the set file as course.json names
it, and its line there. The course graph holds its statement only when its source may be shared; otherwise only its
name ("IMO 1976, problem 2."). The server reads the statement from that file on this Mac at view time (lara-bok's
`parseProblemSet`, cached per file by its stamp; Markdown and plain text only) and never writes it anywhere.

- A set problem's `ProblemRef` has `set: "puzzle" | "olympiad"` and is named by its place: `"IMO 1976 · Problem 2"`,
  a puzzle's printed title after it (`"Amusements in Mathematics · Problem 1: A post-office perplexity"`).
- `GET /api/course/problem/<id>` adds `from: { title, link, copy, file, damaged? }` and `place: { track, trackName,
  unit, unitTitle }` (the trail "Olympiad problems › IMO 1990 › Problem 6") for a set problem. `damaged` is true
  when lara-bok's `likelyDamaged` reads his copy's statement as having lost exponents or fractions; the tutor's
  and explainer's text of such a statement carries a caution. `copy` is `shared`
  (the source may be copied), `own` (read from his own copy), `missing` (the file is not on this Mac: `statement`
  is `[]`, `file` names where it would be, "sets/imo.md") or `changed` (the file no longer holds the problem).
- A daily puzzle and an olympiad-of-the-week game add the same `statement` and `from`.
- A fun track's unit may add `group` (its contest or book) and `ties` (`Named[]`, the concepts its problems are tied
  to, most often first; it teaches none of them).
- The tutor's graph in memory holds each set problem's statement from his copy; only the problem he asks about goes
  into its prompt. Explainers get the graph as stored.

## Pairing from Settings

The Settings page's "Add Lära to ro on this device" makes a device exactly as `lara-server pair` does, in the
same `data/devices.json` (pair-route.ts). The answer holds the device's secret: it is sent once, with
`Cache-Control: no-store`, and never logged, kept elsewhere or sent again.

- `POST /api/pair` `{ label }` → 200 `{ link, device: { id, label } }`. `link` is the `ro-applet://pair?v=1&…` link (the ro browser, BRIDGE.md "Pairing links"; ro still reads a `zephium-applet://` link made before the rename, and so does `parsePairLink`).
  Its `base` is this server's https name on the tailnet: the page's own door when it is https on an `--allow-host`
  `.ts.net` name; else the first `--allow-host` `.ts.net` name, at the HTTPS proxy's port 443 (`--behind-https`) or
  at this server's port (`--tls-cert`). With none: 409 `no-https-name`, and nothing is made. A label is 1 to 64
  characters, trimmed, no control characters (else 400 `label`).
- `GET /api/devices` → 200 `[{ id, label, pairedAt, revoked, lastSeen? }]`, epoch milliseconds; `lastSeen` is the
  newest signed request taken from the device (the replay floor, `replay.json`). No secret.
- `POST /api/devices/<id>/revoke` → 200 `{ id, revoked: true }`; 404 `no-device` for an unknown id. The device's
  signatures stop verifying at once.
- A pair or a revoke must come from this server's own page, or it is 403 `not-from-page`: the header
  `x-lara-pair: 1`, an `Origin` that is the door's own `<scheme>://<host>` (a missing Origin is refused here), and,
  when sent, `Sec-Fetch-Site: same-origin`. A cross-site form cannot set the header, and a cross-site fetch that sets
  it needs a CORS preflight this server never allows. The Host check of every request comes first.
- A request signed by a paired device (`x-zs-*`, verified) may list devices; a pair or a revoke from one is 403
  `signed`: a device never mints devices.
- At most 5 pairs a minute (a sliding window, for the whole server): then 429 `too-many` with `Retry-After`.
- The page keeps the link only in memory and the shown elements, for 5 minutes or until Done, and draws its QR code
  with lara-sida's own encoder (`qr.ts`). Inside ro the section only says Lära is running inside ro.
- On an iPhone or iPad the made link is one tap ("Open in ro"; ro asks first, also for a tap inside a ro page). On a
  Mac a click inside a ro page does not open it yet, so "Copy the link" is the one primary action and the page says to
  paste it in ro: Settings › Applets. A tapped link only adds Lära or pairs it again with the same server; moving Lära
  from another server takes a paste in Settings › Applets (ro `link.rs`).

## Agent on a page

The agent acts on a notebook page at once; each turn is one change group (`meta.group` `turn-<id>`) ending in an
`agent.turn` record that holds its undo plan, so one undo takes the whole turn back. Source: `src/agent-route.ts`,
logic in `lara-delat` (`agent-engine.ts`, folds in `agent.ts`) over `ordna`. The model is the person's choice for
`agent` in "Models" (the tutor's choice by default), else `LARA_AGENT`, else the tutor's; a new choice answers the next
turn, and a device's own (`x-lara-models`) answers its requests. At most `AGENT_MAX_CALLS_PER_DAY` calls a day, written
to `data/ledger-agent.jsonl`. Inside ro with the Mac off, the device's agent uses the synced `agent` choice when it
is an OpenRouter model, else the device's tutor model, on Lära's providers only.

| Route | Body | Answer |
| --- | --- | --- |
| `GET /api/agent?page=` | | `{v, page, on, reason?, who?, sends, costKind, today?, turns[], changes[], neat[]}`: `turns` newest last (`turn, state "applied"\|"undone", by "agent"\|"rule"\|"you", request?, say[], ask?, problems[], cost?, redoable`), `changes` the page's history in plain words (`by, text, refs, turn?, state?`), `neat` the neat layers (`id, rect, cover.strokeIds, shapes, labels, show "neat"\|"ink", by`). |
| `POST /api/agent/turn` | `{page, request ≤ 2000, visible?, selection? {refs?, strokes?}, quick? "tidy"\|"line-up"\|"section"}` | `{ok, turn?, say[], ask?, problems[], convert[{region, want}], model, calls, cost?, costKind}`. With `quick` and no model (or `section`), done by rule, `model` "rule" or "you". No model and no `quick`: `{ok:false, on:false, reason}`. |
| `POST /api/agent/act` | `{page, actions[]}`: the person's own `move` or `resize` (a drag), or `remove {items}` / `duplicate {items, dx, dy}` (a section with its result and its ink, hidden ink too, by id) | as `/turn`, `model` "you": one undoable turn in the history. The model is never given `remove` or `duplicate`. |
| `POST /api/agent/undo` | `{page, turn}` | `{ok, problems[]}`; the record turns "undone". |
| `POST /api/agent/redo` | `{page, turn}` | as `/turn`: the actions again under fresh ids, `redoOf` the old turn; a turn is done again once. |
| `POST /api/agent/neat` | `{page, id, show "neat"\|"ink"}` | `{ok}` |

Errors: 400 bad body; 404 no such neat layer; 422 an entry that does not read (`not-kept`); 429 the day's cap;
503 the model failed; 507 the log is full. An undo that cannot be done whole says so in `problems` (200). Ink is never deleted: a neat layer covers it.


## Speech

Speech to text for the page's text fields (`speech-route.ts`, the catalog and the turn in `packages/tal`, the
provider rule in lara-delat's `speech.ts`). Host and, for a write, Origin are checked as for `/api/`. Keys
(`OPENROUTER_API_KEY`, `OPENAI_API_KEY`) are read from the environment at each call and never kept or returned.
Refusals of the request itself are `{ error, message }`; a provider's failure is a 200 answer that says so.

- `GET /api/speech` → 200 `{ settings, listeners, listener, fixerModels, macKeys, harness, chatModels, today, cap }`:
  the kept settings (`<data>/speech.json`, else the owner's default: Whisper large v3 through OpenRouter on Together,
  fixed by DeepSeek V4.1 Flash), tal's listener catalog with prices, the chosen listener, the fixer models,
  `macKeys` the names of the keys set on this Mac (never a value), `harness` whether Claude Code is on this Mac,
  `today` `{ turns, seconds, usd, unknownCostTurns }` from the ledger for the local day, and the day's cap.
- `PUT /api/speech/settings` (JSON, at most 64 KiB) → 200 `{ settings }`; 400 with plain reasons for a bad value or
  a provider the rule refuses. Kept settings are written to `<data>/speech.json` and appended to the log as a
  `settings.set` with a `speech` part, so every device sees them (and uses them with the Mac off); the log's newest
  `speech` part that passes the rule is used over the file.
- A device that keeps its own settings ("Only on this device") sends them with each call as `settings` (a JSON field
  of the transcribe form, or a key of the JSON body of transcribe and fix), so they pass through ro's bridge too.
  They are checked as a PUT is; settings that do not pass are ignored and the Mac's are used.
- `POST /api/speech/transcribe`: `multipart/form-data` (`file` the recording, `seconds`, `terms` a JSON list) or
  JSON `{ audio (base64), mediaType, seconds, terms? }` (ro's applet bridge carries only strings); at most 26 MB,
  else 413 `too-large`; other types 415. `terms` are at most 50 strings of at most 50 characters, sent only when
  "Use the page for spelling" is on (as the listener's prompt, at most 480 characters). → 200
  `{ ok: true, text, seconds, cost: { usd, kind } }` or `{ ok: false, error: { kind, words } }`: `no-key`,
  `refused` (Apple dictation, or a provider outside the rule), `busy` (over the day's cap, before anything is
  sent; or the provider's 429, with its `Retry-After` wait in the words), and tal's other kinds (`key-refused`,
  `no-credit`, `too-long`, `unsupported-format`, `provider-down`, `unreachable`, …), each in plain words.
- `POST /api/speech/fix` `{ raw, terms? }` (`raw` at most 20,000 characters) → 200
  `{ text, changes, result: "fixed" | "kept" | "failed", cost, model? }`. The fixer is the chosen one: a chat model
  through OpenRouter, or Claude Code on this Mac (model haiku, safe mode). A fix that adds or drops ideas is refused by
  tal's drift guard and the raw words are kept.
- The provider rule: speech goes only to OpenRouter (audio pinned to Together, chat to Wafer, then Sail Research, then
  Together, `allow_fallbacks: false`), to OpenAI, or to Claude Code on this Mac; anything else is refused here before a
  request is made.
- The day's cap: `speech.dailySeconds` and `speech.dailyUsd` in `up`'s settings (flags
  `--speech-daily-seconds`, `--speech-daily-usd`); none by default.
- The ledgers: `<data>/ledger-speech.jsonl` one line a call (when, route, listener or fixer, seconds, usd; never the
  words or the recording), and `<data>/ledger-speech-calls.jsonl` in uttag's shape (tags `speech-listen`,
  `speech-fix`).

## Projects

Projects (the package `parm`, "pärm") are what goes together: all the mathematics in one, personal
notes in another. Their entries are ordinary entries of the change log, kinds `parm.project.set`,
`parm.project.remove`, `parm.item.move` and `parm.pin.set` (packages/parm/README.md has the
payloads). A device inside ro appends them to its host log and they arrive by `/sync/push`,
where pärm's `readParm` checks each one (a payload it does not read refuses the push, as a bad
stroke does). No store of its own and no migration: a log with no pärm entry is one project,
Notes (id `notes`), holding every page. Removing a project never removes a page: while it is
removed, its pages show in Notes; a restore brings back every one not moved since.

### GET /api/projects

→ 200

```jsonc
{
  "v": 1,
  "projects": [Project, ...],          // live, in order; Notes always there; archived ones flagged "archived": true
  "removed": [RemovedProject, ...],    // latest first; "removed" is when (epoch ms); the page lists every one under "Recently deleted"
  "placed": { "page:p1": "math" },     // only the items some move placed
  "pins": { "math": ["calculus"] },    // course tracks pinned to a project
  "counts": { "notes": { "page": 3, "explainer": 1, "tutor-talk": 2, "course-track": 0 }, ... },  // every live project
  "items": { "page:p1": "math", "explainer:<id>": "math", "tutor-talk:note:p1": "math", ... },   // every known item's project
  "from": { "explainer:<id>": "p1", "tutor-talk:note:p1": "p1" },  // the page an explainer or tutor talk was made from
  "heads": { "parm.project:math/name": ["<entry id>"], ... },       // the base a write names
  "conflicts": [ParmConflict, ...],
  "overLimit": false,
  "cursor": "<log cursor>"             // the log position this view was folded at
}
```

The items counted are the pages (the change log), the kept explainers (one made at a note follows
that note's page) and the tutor talks (one per place a question was asked at, named by the place's
key: `note:<page>[/<section>]`, `concept:<id>`, `problem:<id>`, `unit:<id>`, or `anywhere`). A talk
at a note follows its page; a talk with no page is in the first project that pins its course
track, else in Notes. A move of the item itself wins over all of these.

### POST /api/projects/entry

Body `{ "v": 1, "kind": "parm.…", "payload": { … } }`, at most 16 KB (413 beyond).

- 400 `bad-request`: not JSON, or not that shape.
- 400 `bad-entry`: pärm's `readParm` refuses the payload; the message is its words.
- 409 `refused`: pärm's `admit` refuses it against the log as it is ("A new project needs a name.",
  "There are 200 projects already. Delete or merge one first.", "That project was deleted. Restore
  it first.", "That project does not exist.", "That project is not deleted.").
- 200 `{ "v": 1, "id": "<entry id>", "view": <as GET> }`: appended as device `mac-page` with the next
  seq, and `meta.seen` set to the cursor the view was folded at (any `meta` sent is replaced), so a
  write made apart from another device's stays a conflict, not lost.

The page builds every write with pärm's builders (`newProject`, `setProject`, `removeProject`,
`restoreProject`, `moveItem`, `undoMove`), which fill in the base from the view; it makes a new
project's id itself (ten letters a-z), so a device can make one with the Mac away. Inside ro
both paths are answered from the host log (lara-sida `applet-projects.ts`), with the pages only
counted (the explainers and tutor talks are the Mac's).

## Library (lara-server `library.ts`)

The home screen's own data: each note's preview and its pin. Two log kinds from lara-delat
`library.ts`, `library.thumb` `{ v, of, blob, bytes, width, height, paper, strokes }` and
`library.pin` `{ v, of, pinned }`. They name the page in `of`, not `page`, so neither moves the
page's "changed" time. The latest of each kind for a page wins (time, device, seq, id). Sync checks
both (`checkEntry`), and so does the applet (`log-board.ts`).

- `GET /api/library`: `{ "v": 1, "thumbs": { "<page>": { "blob", "bytes", "width", "height", "paper", "strokes" } }, "pins": ["<page>", …] }`,
  latest pinned first.
- `PUT /api/library/thumb` `{ "of", "png": "<base64>", "paper": "auto" | "#rrggbb", "strokes" }`: a real
  PNG of at most 1024 px a side and 64 KB, for a page that exists. The bytes go to the sync blob store
  (so they travel as blobs) and a `library.thumb` entry is appended as `mac-page`. The same blob,
  paper and stroke count as the latest is not appended again. Answers `{ "thumb": <as in GET> }`.
  400 `bad-request` (the PNG is checked by its bytes), 404 `not-found` for an unknown page, 413
  `too-large` past 64 KB of PNG or 128 KB of body.
- `GET /api/library/thumb/<sha256>`: the PNG, `Cache-Control: private, max-age=31536000, immutable`; 404 when unknown.
- `POST /api/library/pin` `{ "of", "pinned": true | false }`: appends `library.pin`; answers as GET.
- `POST /api/pages/<id>/duplicate` `{ "title"? }`: a new page (default title "<title> copy") with the
  page's strokes (new ids), its sections and their converted results and pictures, and its view,
  appended in one turn as `mac-page`. Portals are not copied. Answers `{ "page": <PageSummary> }`; 404
  `not-found` for an unknown page.

Inside ro the same paths are answered from the host's log and blobs (lara-sida `applet-library.ts`).

## Models

The person's choice of model for each job: `GET /api/models` and `PUT /api/models` (lara-server
`models-api.ts`, `models-store.ts`, `live-models.ts`; shapes in lara-delat `models.ts`).

- `GET /api/models` → 200 `{ v: 1, jobs: [ … ] }`, one job each, in this order: `read` (reading
  handwriting), `tutor`, `explainer`, `agent` (the agent on the page; `same-as-tutor` by default),
  `meaning` (search by meaning), `listen`, `fix` (fixing what was heard), `voice` (shown only,
  `editable: false`: it is chosen where an explainer is played). `listen` and `fix` are shown only
  (`editable: false`, `changeIn: "speech"`): they are Settings › Speech's real choice (the log's, else
  data/speech.json, else the owner's default), with its price and spend; the page links to Speech. Each job:
  `{ job, title, route, where, model, name?, price, sends, fallbacks?, providers?, allowedProviders?,
  spend, spendKind, saved, applies, editable, changeIn?, routes: [ { route, words, options: [ { model, name?,
  price, sends? } ], other, sends? } ] }`.
  - `routes` are the ones this Mac can reach (OpenRouter and OpenAI by their key's name being set,
    never its value); `other: true` lets any OpenAI-compatible id be typed.
  - `price` is `{ kind: "list" | "subscription" | "free" | "unknown", words, checked?, unverified? }`,
    only from the tables already in the repository (packages/tal's listener catalog, lara-rost's voice
    prices); Claude Code is `subscription`; every other model is `"Price not known"`.
  - `spend` is `{ today, month }`, each `{ usd | null, calls, unknownCalls }`, the costs the calls
    reported in data/ledger.jsonl, ledger-tutor.jsonl (explainers by tag), ledger-agent.jsonl,
    ledger-embed.jsonl, ledger-speech-calls.jsonl (tags `speech-listen`, `speech-fix`) and
    rost/ledger.jsonl. Refused calls are left out.
  - `applies`: `"now"` (used from the next call) or `"next-start"` (search by meaning, which keeps one
    index per model; the tutor and explainers when the tutor was off at the start).
- `PUT /api/models` `{ patch: { <job>: { route?, model?, fallbacks?, providers? } | null } }` (a job
  given is replaced whole; null forgets it and the job is as the Mac was started) → 200 with the
  view as GET. 400 `bad-request` when the shape does not read, a route is not the job's or not
  reachable here, a model is not an id of its route (Claude Code: `sonnet`, `opus`, `haiku` for
  reading, `opus` for the tutor and the agent), or it names `listen` or `fix` (chosen in Settings › Speech). 400
  `provider-not-allowed` when a provider is outside Lära's fixed list (uttag
  `allowed-providers.ts`: chat to `wafer`, `sail-research`, `together`; embeddings to
  `google-vertex`, `google-ai-studio`), with the reason in plain words. Nothing is saved then.
- A saved patch is written to data/models.json (whole, atomically, mode 0600; model ids and provider
  slugs only, never a key) and appended to the log as a `settings.set` whose patch has a `models`
  part, so every device sees it; a newer `models` change arriving through sync wins over the file.
  The choice over how the Mac was started is part by part: the saved choice, else the flags,
  lara.local.json and LARA_TUTOR.
- A device that keeps a choice for itself sends it with each /api/ request as the header
  `x-lara-models` (a models patch as JSON, at most 4096 bytes; search by meaning is never per device).
  It is checked as strictly as a PUT and, when it passes, that request's reading, tutor, explainer and
  agent calls use it; one that does not pass is ignored. ro's bridge sends no header but `content-type` and
  `accept`, so a page inside ro sends the same JSON as the query field `lara-models` (unpadded base64url of the
  UTF-8 JSON, so the path stays plain URL characters; `models-api.ts` `deviceModelsRaw`), checked the same way; the
  header wins when both come. A path that would be longer than ro's 2048 characters goes without it (the shared
  choices are used). Inside ro the device keeps its choices in the host's kv (`lara.models.thisDevice`), as it keeps
  Settings › Speech's (`lara.speech.thisDevice`) and the paper for new pages (`lara-paper-new`); a browser keeps them
  in localStorage (lara-sida `device-keep.ts`).
- At the call itself, uttag refuses any OpenRouter provider outside the list (`provider-not-allowed`,
  nothing sent) and keeps a call that names none to the allowed ones. Provider names compare by slug,
  whatever their case (`isAllowedProvider`: "Sail Research", "sail-research" and "SAIL_RESEARCH" are one
  provider), so a reply that names an allowed provider as a person reads it is never refused.
  lara-delat's speech lists (`speech.ts`) are a copy held equal to uttag's by lara-sida's
  `provider-lists.test.ts` (lara-delat does not depend on uttag).
- Every OpenRouter chat call with a provider list sends both `provider.order` and `provider.only` (the same list,
  in the order asked; one given stands for both) with `allow_fallbacks: false`: OpenRouter tries them in order and
  never leaves the list (uttag `routingLists`). The owner's order is Wafer, then Sail Research, then Together.
- "Let it think": a chat job's choice may hold `think: true | false` (`read`, `tutor`, `explainer`, `agent`, and
  `fix`, whose `think` alone may be saved here; any other part of `fix` is still Speech's). Absent: off for
  reading and fixing, on for the tutor, the agent and explainers (lara-delat `think.ts`). A job through OpenRouter
  sends it as `reasoning: { enabled }` (uttag `Request.reasoning`); Claude Code is not told. GET gives
  `think: { on, words }` on a row whose model goes through OpenRouter (`words` says what thinking does to cost and
  time when on, from two measured calls), and no `think` elsewhere.
- Reading asks with thinking off unless chosen; an answer out of room (`out-of-room`: the whole allowance spent,
  no content; `cut-short`: cut at the allowance) is asked again once with thinking off (when it was on), then once
  with twice the allowance (at most 16,000), then the fallback models; the card's cost is the whole chain's. Each
  call is booked in data/ledger.jsonl at the cost the provider reported; a failed call that was billed carries
  `why: { kind, status?, finish?, completionTokens?, reasoningTokens? }`, never content.
- `POST /api/models/read-check` (any JSON body) → 200 `{ v: 1, ready: true, model, think, ok, words, steps: [ { model,
  provider?, ms, inputTokens, outputTokens, reasoningTokens?, costUsd?, finish?, reasoning?, maxOutputTokens?, outcome,
  status?, words } ], costUsd? }`: one built-in picture ("2+2=4", lara-delat `reader-check.ts`; none of the person's
  writing) read through the reading chain this request would use (a device's own choice too), each call a step.
  409 `reader-not-ready` with plain words when no reader is set up. The calls are real and booked like a reading.
