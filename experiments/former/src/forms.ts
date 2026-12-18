import { fromCompact, formatCompact, parseCompact, parseJson, toCompact } from './form-a.ts';
import { applyLineEdits, compileLines, writeLines } from './form-c.ts';
import { applyIdOps } from './ops.ts';
import { applyPatch } from './patch.ts';
import { PRIMER_A, PRIMER_B, PRIMER_C } from './primers.ts';
import type { Result } from './result.ts';
import type { View } from './tree.ts';

export type FormId = 'a' | 'b' | 'c';

/** One way for a model to write and edit a view. */
export interface Form {
  id: FormId;
  name: string;
  primer: string;
  /** The view as the model is shown it. */
  writeDoc(view: View): string;
  parseDoc(text: string): Result<View>;
  applyEdit(view: View, text: string): Result<View>;
}

const writeCompact = (v: View): string => formatCompact(toCompact(v));

export const formA: Form = {
  id: 'a',
  name: 'compact JSON, JSON Patch edits',
  primer: PRIMER_A,
  writeDoc: writeCompact,
  parseDoc: parseCompact,
  applyEdit(view, text) {
    const patch = parseJson(text);
    if (!patch.ok) return patch;
    const doc = applyPatch(toCompact(view), patch.value);
    return doc.ok ? fromCompact(doc.value) : doc;
  },
};

export const formB: Form = {
  id: 'b',
  name: 'compact JSON, edits by id',
  primer: PRIMER_B,
  writeDoc: writeCompact,
  parseDoc: parseCompact,
  applyEdit(view, text) {
    const ops = parseJson(text);
    return ops.ok ? applyIdOps(view, ops.value) : ops;
  },
};

export const formC: Form = {
  id: 'c',
  name: 'line form, selector edits',
  primer: PRIMER_C,
  writeDoc: writeLines,
  parseDoc: compileLines,
  applyEdit: applyLineEdits,
};

export const FORMS: readonly Form[] = [formA, formB, formC];
