/**
 * A page's sections, folded from the change log: "section.add", "section.set" and
 * "section.remove" entries (see lara-delat), from device "mac-page" when the page asks and from
 * any device by sync. A page's sections are its section entries folded in arrival order:
 * - an add makes a section once; a second add of the same id, even after a remove, is ignored;
 * - a set replaces each field it gives (order, show, content) on a live section; a content of
 *   another kind than the section's is ignored, since a section keeps its kind;
 * - a remove ends the section for good.
 * Sections are listed by order key, then id (lara-delat's compareSections).
 *
 * A page that has strokes and has never had a section entry is shown as one ink section holding
 * all its visible strokes, the implicit section, so pages made before sections keep working. A
 * change to the implicit section first writes it down as a real one, in the same write.
 */
import {
  ContractError,
  cursorAt,
  DEFAULT_SHOW,
  type Entry,
  type FoldedSections,
  foldSections as foldSectionsShared,
  IMPLICIT_ORDER,
  IMPLICIT_SECTION,
  isPageId,
  isRecord,
  isSectionId,
  type Json,
  KIND_SECTION_ADD,
  KIND_SECTION_REMOVE,
  KIND_SECTION_SET,
  type LoggedEntry,
  MAX_PAYLOAD_BYTES,
  orderBetween,
  payloadBytes,
  readChange,
  type Section,
} from "lara-delat";
import type { ChangeLog } from "./changelog.ts";
import { MAC_PAGE_DEVICE, readLinjeStroke } from "./store.ts";

export { DEFAULT_SHOW, IMPLICIT_ORDER, IMPLICIT_SECTION };
export type { FoldedSections, Section };

/** A request the section store refuses; the server answers 400 bad-request with the message. */
export class SectionInputError extends Error {
  override name = "SectionInputError";
}

/** A section id already used on the page (live or removed); the server answers 409 exists. */
export class SectionExistsError extends Error {
  override name = "SectionExistsError";
}

/** Folds a page's entries into its sections (lara-delat's foldSections, strokes read by linje). Pure. */
export function foldSections(entries: readonly LoggedEntry[], page: string): FoldedSections {
  return foldSectionsShared(entries, page, readLinjeStroke);
}

export interface SectionStore {
  /** The page's sections in order. */
  list(page: string): Promise<Section[]>;
  /** Adds a section from { id?, order?, kind, ink | text | explainer, show? }; without an order it goes last. */
  add(page: string, input: unknown): Promise<Section>;
  /** Changes a section from { order?, show?, kind?, ink | text | explainer } (kind, when given, the section's own); null when the page has no such section. */
  set(page: string, id: string, patch: unknown): Promise<Section | null>;
  /** Removes a section; false when the page has no such section. */
  remove(page: string, id: string): Promise<boolean>;
}

const targetOf = (page: string, id: string): string => "section:" + page + "/" + id;

const checkPage = (page: unknown): string => {
  if (!isPageId(page)) throw new SectionInputError("page must be 1 to 64 of a-z, 0-9 and -, starting with a letter or digit");
  return page;
};

/** Runs lara-delat's reader on a payload, as a device reading the entry would, turning a refusal into a 400. */
function checked(kind: "section.add" | "section.set" | "section.remove", payload: Json): void {
  try {
    readChange(kind, payload);
  } catch (e) {
    if (e instanceof ContractError) throw new SectionInputError(e.message);
    throw e;
  }
  if (payloadBytes(payload) > MAX_PAYLOAD_BYTES) throw new SectionInputError("this section is larger than " + MAX_PAYLOAD_BYTES / 1024 + " KiB; split it");
}

export function createSectionStore(options: { log: ChangeLog; now: () => number; newId: () => string }): SectionStore {
  const { log } = options;
  const entry = (seq: number, kind: string, payload: Json): Entry => ({ id: options.newId(), device: MAC_PAGE_DEVICE, seq, time: options.now(), kind, payload });

  /** The payload that writes the implicit section down as a real one. */
  const implicitAdd = (s: Section, seen: string): Json =>
    ({ v: 1, page: s.page, section: s.id, order: s.order, kind: "ink", ink: s.ink, show: s.show, meta: { seen } }) as unknown as Json;

  const readNow = async (page: string): Promise<FoldedSections> => foldSections(await log.entriesOfPage(page), page);

  return {
    async list(page) {
      return [...(await readNow(checkPage(page))).sections];
    },

    async add(pageIn, input) {
      const page = checkPage(pageIn);
      if (!isRecord(input)) throw new SectionInputError("section must be an object");
      const { id: given, order: givenOrder, show, ...content } = input;
      if (given !== undefined && !isSectionId(given)) throw new SectionInputError("section.id must be 1 to 128 of A-Z, a-z, 0-9, '.', '_' and '-'");
      const id = given ?? options.newId();
      for (const k of Object.keys(content)) {
        if (k !== "kind" && k !== "ink" && k !== "text" && k !== "explainer") throw new SectionInputError("section has an unknown key " + k);
      }
      const before = await readNow(page);
      if (before.used.has(id) || before.sections.some((s) => s.id === id)) throw new SectionExistsError("the page already has a section " + id);
      const order = givenOrder ?? orderBetween(before.sections.at(-1)?.order ?? null, null);
      // The fold was read before this write's turn; the id is checked again inside it, so two adds of one id store one.
      const result = await log.appendLocal((turn) => {
        const seen = cursorAt(turn.head);
        const out: Entry[] = [];
        if (turn.has(targetOf(page, id))) return [];
        const implicit = before.sections.find((s) => s.implicit);
        if (implicit && !turn.has(targetOf(page, implicit.id))) {
          const payload = implicitAdd(implicit, seen);
          checked("section.add", payload);
          out.push(entry(turn.nextSeq(MAC_PAGE_DEVICE), KIND_SECTION_ADD, payload));
        }
        const payload = { v: 1, page, section: id, order, ...content, show: show ?? DEFAULT_SHOW, meta: { seen } } as unknown as Json;
        checked("section.add", payload);
        out.push(entry(turn.nextSeq(MAC_PAGE_DEVICE), KIND_SECTION_ADD, payload));
        return out;
      });
      if (result.added.length === 0) throw new SectionExistsError("the page already has a section " + id);
      const found = (await readNow(page)).sections.find((s) => s.id === id);
      if (!found) throw new Error("the section just written is not in the log");
      return found;
    },

    async set(pageIn, id, patch) {
      const page = checkPage(pageIn);
      if (!isRecord(patch)) throw new SectionInputError("patch must be an object");
      const before = await readNow(page);
      const current = before.sections.find((s) => s.id === id);
      if (!current) return null;
      const { kind: patchKind, ...fields } = patch;
      const key = (["ink", "text", "explainer"] as const).find((k) => fields[k] !== undefined);
      // A patch may name the kind, as a section does; it must be the section's own.
      if ((patchKind !== undefined && patchKind !== current.kind) || (key !== undefined && key !== current.kind)) {
        throw new SectionInputError("a section keeps its kind: this one is " + current.kind);
      }
      await log.appendLocal((turn) => {
        const seen = cursorAt(turn.head);
        const out: Entry[] = [];
        if (current.implicit && !turn.has(targetOf(page, current.id))) {
          const payload = implicitAdd(current, seen);
          checked("section.add", payload);
          out.push(entry(turn.nextSeq(MAC_PAGE_DEVICE), KIND_SECTION_ADD, payload));
        }
        const payload = { ...fields, v: 1, page, section: id, meta: { seen } } as unknown as Json;
        checked("section.set", payload);
        out.push(entry(turn.nextSeq(MAC_PAGE_DEVICE), KIND_SECTION_SET, payload));
        return out;
      });
      return (await readNow(page)).sections.find((s) => s.id === id) ?? null;
    },

    async remove(pageIn, id) {
      const page = checkPage(pageIn);
      const before = await readNow(page);
      const current = before.sections.find((s) => s.id === id);
      if (!current) return false;
      await log.appendLocal((turn) => {
        const seen = cursorAt(turn.head);
        const out: Entry[] = [];
        if (current.implicit && !turn.has(targetOf(page, current.id))) out.push(entry(turn.nextSeq(MAC_PAGE_DEVICE), KIND_SECTION_ADD, implicitAdd(current, seen)));
        const payload: Json = { v: 1, page, section: id, meta: { seen } };
        checked("section.remove", payload);
        out.push(entry(turn.nextSeq(MAC_PAGE_DEVICE), KIND_SECTION_REMOVE, payload));
        return out;
      });
      return true;
    },
  };
}
