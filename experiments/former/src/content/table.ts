import type { IdOp } from '../ops.ts';
import { cloneView, type TableView } from '../tree.ts';
import type { EditSpec } from './edit-spec.ts';

/** T1: five trig identities, with \frac, \tan and an absolute value written with | bars. */
export const tableReference: TableView = {
  view: 'table',
  id: 'trig',
  title: 'Five trig identities',
  columns: [
    { id: 'name', title: 'Name', kind: 'text' },
    { id: 'use', title: 'When to use', kind: 'text' },
    { id: 'f', title: 'Formula', kind: 'tex' },
  ],
  rows: [
    { id: 'pyth', cells: { name: 'Pythagorean identity', use: 'Swap a sine square for a cosine square', f: String.raw`\sin^2\theta + \cos^2\theta = 1` } },
    { id: 'tanq', cells: { name: 'Tangent quotient', use: 'Rewrite tan in sine and cosine', f: String.raw`\tan\theta = \frac{\sin\theta}{\cos\theta}` } },
    { id: 'dbl', cells: { name: 'Double angle', use: 'Split a doubled angle', f: String.raw`\sin 2\theta = 2\sin\theta\cos\theta` } },
    {
      id: 'half',
      cells: { name: 'Half angle', use: 'Find the cosine of half an angle', f: String.raw`\left|\cos\frac{\theta}{2}\right| = \sqrt{\frac{1 + \cos\theta}{2}}` },
    },
    {
      id: 'sum',
      cells: { name: 'Tangent of a sum', use: 'Add two angles inside tan', f: String.raw`\tan(a + b) = \frac{\tan a + \tan b}{1 - \tan a \tan b}` },
    },
  ],
  options: {
    highlight: 'f',
    hidden: [],
    open: { row: 'tanq', steps: [String.raw`Start from \tan\theta = \frac{y}{x} on the unit circle`, String.raw`Put y = \sin\theta and x = \cos\theta`] },
  },
};

/** The scripted reorder every table edit starts from. */
export function reorderTable(t: TableView): TableView {
  const c = cloneView(t);
  c.rows = [3, 0, 4, 1, 2].map((i) => cloneView(t).rows[i]!);
  return c;
}

const row = (t: TableView, id: string): Record<string, string> => t.rows.find((r) => r.id === id)!.cells;
const col = (t: TableView, id: string) => t.columns.find((c) => c.id === id)!;

const DBL = String.raw`\sin 2\theta = 2\sin\theta\,\cos\theta`;
const HALF_STEPS = [String.raw`Start from \cos\theta = 2\cos^2\frac{\theta}{2} - 1`, String.raw`Solve for \left|\cos\frac{\theta}{2}\right|`];
const COT = { name: 'Cotangent quotient', use: 'Rewrite cot in sine and cosine', f: String.raw`\cot\theta = \frac{\cos\theta}{\sin\theta}` };

const ops = (...xs: IdOp[]): IdOp[] => xs;

export const tableEdits: EditSpec<TableView>[] = [
  {
    say: `In row dbl, set the f cell to exactly the next line.\n${DBL}`,
    change: (t) => void (row(t, 'dbl').f = DBL),
    b: ops({ op: 'set', at: 'row:dbl', cells: { f: DBL } }),
    c: `~ cell:dbl.f ${DBL}`,
  },
  {
    say: 'Change the title of column use to: Use it when',
    change: (t) => void (col(t, 'use').title = 'Use it when'),
    b: ops({ op: 'set', at: 'col:use', title: 'Use it when' }),
    c: '~ col:use title="Use it when"',
  },
  {
    say: 'Hide column use.',
    change: (t) => void t.options.hidden.push('use'),
    b: ops({ op: 'set', at: 'col:use', hidden: true }),
    c: '~ col:use hidden',
  },
  {
    say: 'Sort the table by column name, ascending.',
    change: (t) => void (t.options.sort = { col: 'name', dir: 'asc' }),
    b: ops({ op: 'set', at: 'table', sort: ['name', 'asc'] }),
    c: '~ table sort=name:asc',
  },
  {
    say: 'Highlight column name instead of column f.',
    change: (t) => void (t.options.highlight = 'name'),
    b: ops({ op: 'set', at: 'col:name', highlight: true }),
    c: '~ col:name highlight',
  },
  {
    say: `Open row half instead of the row open now. Its steps, one per line, are exactly:\n${HALF_STEPS.join('\n')}`,
    change: (t) => void (t.options.open = { row: 'half', steps: [...HALF_STEPS] }),
    b: ops({ op: 'set', at: 'row:half', open: true, steps: HALF_STEPS }),
    c: `~ row:half open\n${HALF_STEPS.map((s) => `+ step ${s}`).join('\n')}`,
  },
  {
    say: `Add a row cot at the end. Its cells, each exactly the rest of its line:\nname: ${COT.name}\nuse: ${COT.use}\nf: ${COT.f}`,
    change: (t) => void t.rows.push({ id: 'cot', cells: { ...COT } }),
    b: ops({ op: 'add', at: 'row:cot', cells: COT }),
    c: `+ row:cot | ${COT.name} | ${COT.use} | ${COT.f}`,
  },
  {
    say: 'Remove row sum.',
    change: (t) => void (t.rows = t.rows.filter((r) => r.id !== 'sum')),
    b: ops({ op: 'remove', at: 'row:sum' }),
    c: '- row:sum',
  },
  {
    say: 'In row pyth, set the use cell to: Replace one square with the other',
    change: (t) => void (row(t, 'pyth').use = 'Replace one square with the other'),
    b: ops({ op: 'set', at: 'row:pyth', cells: { use: 'Replace one square with the other' } }),
    c: '~ cell:pyth.use Replace one square with the other',
  },
  {
    say: 'Close the open row, so no row is open.',
    change: (t) => void delete t.options.open,
    b: ops({ op: 'set', at: 'row:tanq', open: false }),
    c: '~ row:tanq closed',
  },
];
