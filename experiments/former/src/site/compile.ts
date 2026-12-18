import { referenceTasks } from '../content/index.ts';
import { findCorruptions } from '../fidelity.ts';
import { FORMS } from '../forms.ts';
import { stripFence } from '../score.ts';
import type { EditTask } from '../tasks.ts';
import type { View } from '../tree.ts';
import type { El } from './html.ts';
import { renderView } from './views.ts';

export const MAX_BODY = 64 * 1024;

/** What the reader can compile: a whole view, or an edit made on the start view of one family. */
export const TARGETS = ['write', 'edit-table', 'edit-graph', 'edit-scene'] as const;
export type Target = (typeof TARGETS)[number];

export type CompileReply = { ok: true; tree: El; warnings: string[] } | { ok: false; error: string };

const starts = new Map<string, View>(
  referenceTasks()
    .filter((t): t is EditTask => t.kind === 'edit')
    .map((t) => [t.group, t.start]),
);

/** The view an edit target starts from. */
export const startOf = (target: Exclude<Target, 'write'>): View => starts.get(target)!;

/** Compiles one source in one form; pure. The input is whatever JSON the browser sent. */
export function compileRequest(body: unknown): { status: number; reply: CompileReply } {
  const bad = (error: string): { status: number; reply: CompileReply } => ({ status: 400, reply: { ok: false, error } });
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return bad('send an object: { form, target, text }');
  const b = body as Record<string, unknown>;
  const form = FORMS.find((f) => f.id === b.form);
  if (!form) return bad('form must be "a", "b" or "c"');
  if (typeof b.target !== 'string' || !(TARGETS as readonly string[]).includes(b.target)) return bad(`target must be one of ${TARGETS.join(', ')}`);
  if (typeof b.text !== 'string') return bad('text must be a string');
  const target = b.target as Target;
  const text = stripFence(b.text);
  const r = target === 'write' ? form.parseDoc(text) : form.applyEdit(startOf(target), text);
  if (!r.ok) return { status: 200, reply: { ok: false, error: r.error } };
  const warnings = findCorruptions(null, r.value).map((c) => `field ${c.key} holds a control character (a tab, form feed or similar), most likely a backslash lost in JSON`);
  return { status: 200, reply: { ok: true, tree: renderView(r.value, `live-${form.id}`), warnings } };
}
