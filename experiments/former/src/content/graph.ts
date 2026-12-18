import type { IdOp } from '../ops.ts';
import { cloneView, type GraphView } from '../tree.ts';
import type { EditSpec } from './edit-spec.ts';

const DER_SVG = '<svg viewBox="0 0 10 10"><path d="M1 9 L9 1"/></svg>';

/** T2: eight calculus concepts from limits to the chain rule, nine prerequisite links and a tour. */
export const graphReference: GraphView = {
  view: 'graph',
  id: 'calc',
  title: 'Calculus from limits to the chain rule',
  nodes: [
    { id: 'lim', title: 'Limit', one_line: 'The value a function approaches', short: 'As x gets close to a, f(x) gets close to L.' },
    { id: 'cont', title: 'Continuity', one_line: 'No jumps and no holes', short: 'f is continuous at a when its limit at a equals f(a).' },
    { id: 'dq', title: 'Difference quotient', one_line: 'Average rate over a small step', short: '(f(x + h) - f(x)) / h is the slope of a secant line.' },
    { id: 'der', title: 'Derivative', one_line: 'Instant rate of change', short: 'The limit of the difference quotient as h goes to 0.', svg: DER_SVG },
    { id: 'pow', title: 'Power rule', one_line: 'Bring the power down', short: 'The derivative of x^n is n x^(n - 1).' },
    { id: 'prod', title: 'Product rule', one_line: 'Derivative of a product', short: "(fg)' = f'g + fg'." },
    { id: 'comp', title: 'Function composition', one_line: 'A function inside a function', short: '(f o g)(x) = f(g(x)).' },
    { id: 'chain', title: 'Chain rule', one_line: 'Derivative of a composition', short: "(f o g)'(x) = f'(g(x)) g'(x)." },
  ],
  edges: [
    ['lim', 'cont'],
    ['lim', 'dq'],
    ['cont', 'der'],
    ['dq', 'der'],
    ['der', 'pow'],
    ['der', 'prod'],
    ['pow', 'prod'],
    ['der', 'chain'],
    ['comp', 'chain'],
  ].map(([from, to]) => ({ from: from!, to: to!, kind: 'prereq' })),
  tours: [{ id: 'main', title: 'From limits to the chain rule', stops: ['lim', 'cont', 'dq', 'der', 'pow', 'prod', 'comp', 'chain'] }],
};

/** The scripted reorder every graph edit starts from. */
export function reorderGraph(g: GraphView): GraphView {
  const c = cloneView(g);
  c.nodes = [7, 2, 5, 0, 3, 6, 1, 4].map((i) => cloneView(g).nodes[i]!);
  c.edges.reverse();
  return c;
}

const node = (g: GraphView, id: string) => g.nodes.find((n) => n.id === id)!;
const edge = (g: GraphView, from: string, to: string) => g.edges.find((e) => e.from === from && e.to === to)!;
const ops = (...xs: IdOp[]): IdOp[] => xs;

const DER_SHORT = 'The limit of (f(x + h) - f(x)) / h as h goes to 0.';
const IMPL = { title: 'Implicit differentiation', one_line: 'Differentiate both sides', short: 'Treat y as a function of x and use the chain rule.' };
const LIM_SVG = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="1"/></svg>';
const NEW_STOPS = ['lim', 'dq', 'cont', 'der', 'pow', 'prod', 'comp', 'chain'];

export const graphEdits: EditSpec<GraphView>[] = [
  {
    say: `Set the short text of node der to exactly the next line.\n${DER_SHORT}`,
    change: (g) => void (node(g, 'der').short = DER_SHORT),
    b: ops({ op: 'set', at: 'node:der', short: DER_SHORT }),
    c: `~ cell:der.short ${DER_SHORT}`,
  },
  {
    say: 'Change the title of node comp to: Composition',
    change: (g) => void (node(g, 'comp').title = 'Composition'),
    b: ops({ op: 'set', at: 'node:comp', title: 'Composition' }),
    c: '~ cell:comp.title Composition',
  },
  {
    say: 'Add an edge from comp to der, of kind related.',
    change: (g) => void g.edges.push({ from: 'comp', to: 'der', kind: 'related' }),
    b: ops({ op: 'add', at: 'edge:comp>der', kind: 'related' }),
    c: '+ edge:comp>der kind=related',
  },
  {
    say: 'Remove the edge from pow to prod.',
    change: (g) => void (g.edges = g.edges.filter((e) => !(e.from === 'pow' && e.to === 'prod'))),
    b: ops({ op: 'remove', at: 'edge:pow>prod' }),
    c: '- edge:pow>prod',
  },
  {
    say: `Add a node impl at the end, with an edge from chain to impl of kind prereq. Its fields, each exactly the rest of its line:\ntitle: ${IMPL.title}\none_line: ${IMPL.one_line}\nshort: ${IMPL.short}`,
    change: (g) => {
      g.nodes.push({ id: 'impl', ...IMPL });
      g.edges.push({ from: 'chain', to: 'impl', kind: 'prereq' });
    },
    b: ops({ op: 'add', at: 'node:impl', ...IMPL }, { op: 'add', at: 'edge:chain>impl', kind: 'prereq' }),
    c: `+ node:impl | ${IMPL.title} | ${IMPL.one_line} | ${IMPL.short}\n+ edge:chain>impl kind=prereq`,
  },
  {
    say: 'Remove node prod, with every edge that touches it and its stop on the tour.',
    change: (g) => {
      g.nodes = g.nodes.filter((n) => n.id !== 'prod');
      g.edges = g.edges.filter((e) => e.from !== 'prod' && e.to !== 'prod');
      for (const t of g.tours) t.stops = t.stops.filter((s) => s !== 'prod');
    },
    b: ops({ op: 'remove', at: 'node:prod' }),
    c: '- node:prod',
  },
  {
    say: 'Change the title of tour main to: Limits to the chain rule, step by step',
    change: (g) => void (g.tours[0]!.title = 'Limits to the chain rule, step by step'),
    b: ops({ op: 'set', at: 'tour:main', title: 'Limits to the chain rule, step by step' }),
    c: '~ tour:main title="Limits to the chain rule, step by step"',
  },
  {
    say: `Make the stops of tour main, in order: ${NEW_STOPS.join(' ')}`,
    change: (g) => void (g.tours[0]!.stops = [...NEW_STOPS]),
    b: ops({ op: 'set', at: 'tour:main', stops: NEW_STOPS }),
    c: `~ tour:main stops="${NEW_STOPS.join(' ')}"`,
  },
  {
    say: `Give node lim this svg, exactly the next line.\n${LIM_SVG}`,
    change: (g) => void (node(g, 'lim').svg = LIM_SVG),
    b: ops({ op: 'set', at: 'node:lim', svg: LIM_SVG }),
    c: `~ cell:lim.svg ${LIM_SVG}`,
  },
  {
    say: 'Change the kind of the edge from comp to chain to: uses',
    change: (g) => void (edge(g, 'comp', 'chain').kind = 'uses'),
    b: ops({ op: 'set', at: 'edge:comp>chain', kind: 'uses' }),
    c: '~ edge:comp>chain kind=uses',
  },
];
