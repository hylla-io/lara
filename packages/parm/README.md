# pärm

pärm (Swedish for "binder") holds Lära's **projects**: what goes together. All the mathematics and
its notes in one project, personal things in another, tasks in a third. In the app the word is
"Projects".

It is a small library with no dependencies: types, checks for each entry, one pure fold from a log
of entries to the projects, and the helpers a page needs (search, recent, counts, sort, the project
for a new page). It reads no clock, file or network. It could be its own repository.

## The model

```ts
interface Project {
  id: string;            // 1 to 64 of a-z, 0-9 and -, like a page id
  name: string;          // 1 to 80 characters, one line, trimmed, NFC
  colour?: Colour;       // "grey" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "purple" | "pink"
  icon?: Icon;           // "book" | "calculator" | "flask" | "globe" | "music" | "heart" | "home" | "briefcase" | "pencil" | "star" | "leaf" | "code"
  order: string;         // an order key: projects sort by it, then by id
  archived?: true;       // kept, hidden from the usual lists
  default?: true;        // the default project
  created: number;       // epoch ms of its first entry
  active: number;        // epoch ms of the last entry that touched it
}
```

- **Items.** `{kind: "page" | "explainer" | "tutor-talk" | "course-track", id}`. A page lives in
  exactly one project; moving it is one entry. An explainer or a tutor talk follows the page it was
  made from until it is moved on its own. A course track is *pinned*: a link, not ownership, so one
  track can be pinned to several projects.
- **The default project**, id `notes`, name "Notes", exists with no entry and holds everything no
  entry has filed. A notebook made before projects needs no migration: all its pages are in Notes.
  It can be renamed, coloured, given an icon and moved in the order. It cannot be removed or archived.
- **Removing a project never removes a page.** The remove touches no item. While a project is
  removed, its items show in Notes. Undo is a restore: every item not moved since comes back. The
  log itself records where each item was, so undo is exact, even with moves made on another device
  at the same time.
- **Archiving** hides a project from the usual lists; its items stay in it.
- **Limits.** 200 live projects (Notes and archived ones counted), names of 80 characters, 16 ids in
  a base, item ids of 128 characters. Every payload is under 4 KB; the host log takes 256 KB.

## The entries

Each is a kind and a payload, the payload versioned by `v`, as in lara-delat. Every write names its
`base`: the ids of the entries it replaces, as the writing device saw them. An empty base says it
saw none. Any payload may carry `meta.seen`, the pull cursor, which lara-delat's `conflicts()` reads.

| kind | payload | what it does |
| --- | --- | --- |
| `parm.project.set` | `{v: 1, project, name?, colour?: Colour \| null, icon?: Icon \| null, order?, archived?: boolean, restore?: true, base, meta?}` | makes a project, or changes the fields given; `null` takes a colour or icon away; `restore` brings a removed project back |
| `parm.project.remove` | `{v: 1, project, base, meta?}` | removes a project (never `notes`) |
| `parm.item.move` | `{v: 1, item: {kind: "page" \| "explainer" \| "tutor-talk", id}, to, from?, base, meta?}` | moves an item; `from` is where it was, for undo |
| `parm.pin.set` | `{v: 1, project, track, pinned: boolean, base, meta?}` | pins a course track to a project, or unpins it |

`readParm(kind, payload)` checks one entry alone and throws `ParmError` with a plain reason.
`admit(view, change)` checks it against the view the writer holds (a new project needs a name, at
most 200, no move to a removed project) and returns the reason it is refused, or null. The server
and the page call both. The fold refuses nothing: an entry another device admitted is folded as it is.

## The fold

`fold(entries)` → `ParmView`: `projects` (live, in order, Notes always there), `removed`,
`placed`, `pins`, `heads`, `conflicts`, `overLimit`, `skipped`. With it: `projectOf(view, item,
from?)`, `itemsOf(view, project, known)`, `heldBy`, `pinsOf`, `projectsPinning`.

The fold depends on the **set** of entries only, never their order: two devices holding the same
entries see the same projects. An entry that comes twice counts once. Each thing a write changes is
a field: a project's name, colour, icon, order, archived and life; an item's place; a pin. Every write
to a field is a version. A version stops being a head when a later write to that field names it in
its base, or when its own device writes that field again. One head is the value. Two or more heads
with different values are a **conflict**: all kept, the latest shown meanwhile (by time, then device,
seq and id, so every device shows the same one). A write that names every head resolves it. A
rename on one device and a new colour on another do not clash: they are different fields.

## An example

```ts
import { fold, type LogEntry, moveItem, newProject, type ParmWrite, projectOf, removeProject, restoreProject, searchProjects } from "parm";

const log: LogEntry[] = [];               // the host log, or data/log/changes.jsonl
const append = (w: ParmWrite) => log.push({ id: crypto.randomUUID(), device: "ipad", seq: log.length + 1, time: Date.now(), ...w });

append(newProject(fold(log), "math", { name: "Matematik", icon: "calculator", colour: "blue" }));
append(moveItem(fold(log), { kind: "page", id: "p1" }, "math"));
projectOf(fold(log), { kind: "page", id: "p1" });                    // "math"
projectOf(fold(log), { kind: "explainer", id: "x1" }, "p1");          // "math": it follows its page
searchProjects(fold(log), "matem").map((p) => p.name);                // ["Matematik"]

append(removeProject(fold(log), "math"));
projectOf(fold(log), { kind: "page", id: "p1" });                    // "notes"
append(restoreProject(fold(log), "math"));
projectOf(fold(log), { kind: "page", id: "p1" });                    // "math" again
```

## CONTRACT

Wired: lara-server answers it (apps/lara-server/CONTRACT.md, "Projects", which is the contract now);
[docs/api.md](docs/api.md) was the proposal. In short:
`GET /api/projects` answers the folded view as JSON; `POST /api/projects/entry` takes one
`{v: 1, kind, payload}`, checks it with `readParm` and `admit`, appends it to the change log and
answers the new view. A device inside Zephium appends the same entries to the host log and syncs
them as any other entry.

## Tests

`bun test` in this folder: table tests beside each file, and `property.test.ts`, which folds 60
generated logs (three devices writing apart, `test-gen.ts`) and checks that order and repeats do not
matter, that every item is in exactly one live project, that a move's undo and a restore put things
back, and what a conflict is.

Licence: Apache-2.0, as the repository.
