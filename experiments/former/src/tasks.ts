import type { IdOp } from './ops.ts';
import type { View } from './tree.ts';

export interface WriteTask {
  kind: 'write';
  id: string;
  group: string;
  /** What the model is told to write. */
  spec: string;
  reference: View;
}

export interface EditTask {
  kind: 'edit';
  id: string;
  group: string;
  /** The change, in plain words. */
  say: string;
  /** The reordered view the edit is made on. */
  start: View;
  expected: View;
  /** Reference answers in forms B and C; form A's is the patch between start and expected. */
  answers: { b: IdOp[]; c: string };
}

export type Task = WriteTask | EditTask;
