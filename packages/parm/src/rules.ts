/**
 * What a writer checks before it writes, and the writes the page makes. readParm checks an entry
 * alone; admit checks it against the view the writer holds: the server calls it on POST
 * /api/projects/entry, the page before it appends to the host log. The fold never refuses: an entry
 * another device admitted against its own view is folded as it is (see fold.ts).
 */
import {
  baseFor, type ParmView, placeOf, projectOf,
} from "./fold.ts";
import {
  type ItemMove, itemTarget, KIND_ITEM_MOVE, KIND_PIN_SET, KIND_PROJECT_REMOVE, KIND_PROJECT_SET, type ParmChange, type ParmWrite, payloadOf, pinTarget, type ProjectField,
  projectTarget, type ProjectSet, readParm,
} from "./entries.ts";
import { type Colour, DEFAULT_PROJECT, type Icon, MAX_BASE, MAX_PROJECTS, type OwnedItem } from "./model.ts";
import { keyAfterAll } from "./order.ts";

/** Why a change cannot be made now; null when it can. Plain words, for the person. */
export function admit(view: ParmView, change: ParmChange): string | null {
  switch (change.kind) {
    case KIND_PROJECT_SET: {
      const live = view.byId.get(change.project);
      const gone = view.removed.find((p) => p.id === change.project);
      if (change.restore === true) return gone === undefined ? "That project is not deleted." : null;
      if (gone !== undefined) return "That project was deleted. Restore it first.";
      if (live === undefined) {
        if (change.name === undefined) return "A new project needs a name.";
        if (view.projects.length >= MAX_PROJECTS) return "There are " + MAX_PROJECTS + " projects already. Delete or merge one first.";
      }
      return null;
    }
    case KIND_PROJECT_REMOVE:
      return view.byId.has(change.project) ? null : "That project does not exist.";
    case KIND_ITEM_MOVE: {
      if (!view.byId.has(change.to)) return "That project does not exist.";
      return null;
    }
    case KIND_PIN_SET:
      return view.byId.has(change.project) ? null : "That project does not exist.";
  }
}

/**
 * Whether a move was written against where the item is now (its from), given the page it was made
 * from for an explainer or tutor talk. A move that is stale is still admitted (the newer move wins
 * by its base); the page may say "it had moved to X".
 */
export function isStaleMove(view: ParmView, move: ItemMove, madeFrom?: string): boolean {
  return move.from !== undefined && move.from !== projectOf(view, move.item, madeFrom);
}

const write = <C extends ParmChange>(change: C): ParmWrite => {
  // Every write the page makes reads back: the builders cannot make an entry the fold would skip.
  readParm(change.kind, payloadOf(change));
  return { kind: change.kind, payload: payloadOf(change) } as ParmWrite;
};

const capBase = (base: string[]): string[] => base.slice(0, MAX_BASE);

/** A new project at the end of the order. The id is the caller's (a fresh one). */
export function newProject(view: ParmView, id: string, fields: { name: string; colour?: Colour; icon?: Icon }): ParmWrite {
  const order = keyAfterAll(view.projects.map((p) => p.order));
  return write<ProjectSet>({ kind: KIND_PROJECT_SET, v: 1, project: id, name: fields.name, ...(fields.colour !== undefined ? { colour: fields.colour } : {}), ...(fields.icon !== undefined ? { icon: fields.icon } : {}), order, base: [] });
}

/** A change of some fields of a project: renaming, a colour, an icon, a place in the order, archiving. */
export function setProject(
  view: ParmView,
  id: string,
  patch: { name?: string; colour?: Colour | null; icon?: Icon | null; order?: string; archived?: boolean },
): ParmWrite {
  const fields = (Object.keys(patch) as ProjectField[]).filter((f) => patch[f as keyof typeof patch] !== undefined);
  return write<ProjectSet>({ kind: KIND_PROJECT_SET, v: 1, project: id, ...patch, base: capBase(baseFor(view, fields.map((f) => projectTarget(id, f)))) } as ProjectSet);
}

export function removeProject(view: ParmView, id: string): ParmWrite {
  return write({ kind: KIND_PROJECT_REMOVE, v: 1, project: id, base: capBase(baseFor(view, [projectTarget(id, "life")])) });
}

/** Undoes a remove: the project and every item not moved since come back. */
export function restoreProject(view: ParmView, id: string): ParmWrite {
  return write<ProjectSet>({ kind: KIND_PROJECT_SET, v: 1, project: id, restore: true, base: capBase(baseFor(view, [projectTarget(id, "life")])) });
}

/** Moves an item; from is where it shows now (for its undo). */
export function moveItem(view: ParmView, item: OwnedItem, to: string, madeFrom?: string): ParmWrite {
  const from = projectOf(view, item, madeFrom);
  return write<ItemMove>({ kind: KIND_ITEM_MOVE, v: 1, item: { kind: item.kind, id: item.id }, to, from, base: capBase(baseFor(view, [itemTarget(item)])) });
}

/** Undoes a move: back to where the move says it was (the default project when it says nothing). */
export function undoMove(view: ParmView, move: ItemMove): ParmWrite {
  return write<ItemMove>({ kind: KIND_ITEM_MOVE, v: 1, item: move.item, to: move.from ?? DEFAULT_PROJECT, from: move.to, base: capBase(baseFor(view, [itemTarget(move.item)])) });
}

export function pinTrack(view: ParmView, project: string, track: string, pinned: boolean): ParmWrite {
  return write({ kind: KIND_PIN_SET, v: 1, project, track, pinned, base: capBase(baseFor(view, [pinTarget(project, track)])) });
}

/** Whether an explainer or tutor talk follows its page (nothing moved it on its own). */
export function followsPage(view: ParmView, item: OwnedItem): boolean {
  return item.kind !== "page" && placeOf(view, item) === null;
}
