/**
 * What a board operation writes to storage, as plain data: a store turns these into its
 * own calls; tests read them directly. The retention mode decides which strokes are kept.
 */
import type { Stroke } from "linje";
import type { Op } from "./board.ts";
import { portalToEntry, sectionToEntry } from "./entries.ts";
import { type RetentionMode, strokesToStore } from "./retention.ts";
import type { Section } from "./sections.ts";

export type StoreWrite =
  | { readonly kind: "putStroke"; readonly stroke: Stroke }
  | { readonly kind: "deleteStroke"; readonly id: string }
  | { readonly kind: "putEntry"; readonly key: string; readonly value: unknown }
  | { readonly kind: "deleteEntry"; readonly key: string };

export interface PersistContext {
  readonly mode: RetentionMode;
  readonly sections: Iterable<Section>;
  readonly strokeOf: (id: string) => Stroke | undefined;
}

export const sectionKey = (id: string): string => "section:" + id;
export const portalKey = (id: string): string => "portal:" + id;

export function writesFor(op: Op, ctx: PersistContext): StoreWrite[] {
  const keep = (ids: string[]): Set<string> => strokesToStore(ctx.mode, ids, ctx.sections);
  switch (op.kind) {
    case "add": {
      const ok = keep(op.strokes.map((p) => p.stroke.meta.id));
      return op.strokes.filter((p) => ok.has(p.stroke.meta.id)).map((p) => ({ kind: "putStroke", stroke: p.stroke }));
    }
    case "remove":
      return ctx.mode === "never-store" ? [] : op.strokes.map((p) => ({ kind: "deleteStroke", id: p.stroke.meta.id }));
    case "move": {
      const ok = keep([...op.ids]);
      const out: StoreWrite[] = [];
      for (const id of op.ids) {
        const s = ctx.strokeOf(id);
        if (s && ok.has(id)) out.push({ kind: "putStroke", stroke: s });
      }
      return out;
    }
    case "section": {
      const out: StoreWrite[] = [];
      if (op.before && (!op.after || op.after.id !== op.before.id)) out.push({ kind: "deleteEntry", key: sectionKey(op.before.id) });
      if (op.after) {
        out.push({ kind: "putEntry", key: sectionKey(op.after.id), value: sectionToEntry(op.after) });
        if (ctx.mode === "drop-after-convert" && op.after.status.state === "converted") {
          for (const id of op.after.strokeIds) out.push({ kind: "deleteStroke", id });
        }
      }
      return out;
    }
    case "portal": {
      const out: StoreWrite[] = [];
      if (op.before && (!op.after || op.after.id !== op.before.id)) out.push({ kind: "deleteEntry", key: portalKey(op.before.id) });
      if (op.after) out.push({ kind: "putEntry", key: portalKey(op.after.id), value: portalToEntry(op.after) });
      return out;
    }
    case "batch":
      return op.ops.flatMap((o) => writesFor(o, ctx));
  }
}
