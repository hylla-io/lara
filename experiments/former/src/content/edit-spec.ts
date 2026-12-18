import type { IdOp } from '../ops.ts';
import type { View } from '../tree.ts';

/** One edit task: the plain words a model is given, the expected change written directly on the tree, and reference answers in forms B and C. */
export interface EditSpec<V extends View> {
  say: string;
  change(view: V): void;
  b: IdOp[];
  c: string;
}
