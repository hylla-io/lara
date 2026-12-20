# Projects over HTTP: a proposal

Wired since: apps/lara-server/CONTRACT.md, "Projects", is the contract now (it adds `items` and `from`
to the answer, every known item's project and the page an explainer or tutor talk was made from).
This was the shape pärm proposed for lara-server and the page, in the style of
`apps/lara-server/CONTRACT.md`: JSON bodies, errors as `{ error, message }`, Host, Origin and the
content type checked before a write reaches the route, as for every other write.

## Where the entries live

pärm entries are ordinary entries of the change log (`data/log/changes.jsonl` on the server, the
host log inside Zephium), kinds `parm.project.set`, `parm.project.remove`, `parm.item.move`,
`parm.pin.set`. A device inside Zephium appends them with `log.append` and they reach the server
by the existing sync push, as strokes do. The server folds the whole log with `fold` (it passes
other kinds over). No new store, no migration: a log with no pärm entry folds to one project, Notes,
holding every page.

## GET /api/projects

→ 200

```jsonc
{
  "v": 1,
  "projects": [Project, ...],           // live, in order; Notes always present; archived ones flagged
  "removed": [RemovedProject, ...],     // for "Recently deleted" and undo; latest first
  "placed": { "page:p1": "math", "explainer:x1": "home" },  // only items some move placed
  "pins": { "math": ["calculus"] },
  "counts": { "math": { "page": 3, "explainer": 1, "tutor-talk": 0, "course-track": 1 }, ... },
  "heads": { "parm.project:math/name": ["<entry id>"], ... },  // the base a write names
  "conflicts": [ParmConflict, ...],
  "overLimit": false,
  "cursor": "1.420"                     // the log position this view is folded to
}
```

`counts` is the one thing the page cannot fold alone: the server knows every page (foldPagesOf),
explainer and tutor talk, with the page each was made from, and passes them to `countsOf` as
`known`. Everything else is `fold`'s view, maps written as objects.

## POST /api/projects/entry

Body: `{ "v": 1, "kind": "parm.…", "payload": { … } }`, at most 16 KB.

1. `readParm(kind, payload)`: a fault → 400 `{ "error": "bad-entry", "message": <its words> }`.
2. `admit(fold(log), change)`: a reason → 409 `{ "error": "refused", "message": <its words> }`
   ("A new project needs a name.", "There are 200 projects already. …", "That project was deleted.
   Restore it first.", "That project does not exist.").
3. Append as device `mac-page` with the next seq and `meta.seen` set to the cursor the view was
   folded at, so `conflicts()` can tell a write made apart.
4. → 200 `{ "v": 1, "id": "<entry id>", "view": <as GET> }`.

A stale write is not refused: a move whose `from` is not where the item is now (`isStaleMove`)
still goes in, and its base decides; the answer carries the view, and the page may say "it had moved
to X". The page builds its writes with `newProject`, `setProject`, `removeProject`,
`restoreProject`, `moveItem`, `undoMove` and `pinTrack`, which fill in the base from the view.

## Not in this proposal

- Making the project id: the page makes it (a short random id, a-z and 0-9) so it can write offline.
- Filtering `GET /api/pages` by project: the page filters with `projectOf`; a `?project=` query can
  come later if the list grows large.
