/** The stored form: one checked JSON tree per view. */
export type ColumnKind = 'text' | 'tex';
export const COLUMN_KINDS: readonly ColumnKind[] = ['text', 'tex'];
export type SortDir = 'asc' | 'desc';
export type Drag = 'free' | 'circle' | 'x' | 'y' | 'fixed';
export const DRAGS: readonly Drag[] = ['free', 'circle', 'x', 'y', 'fixed'];
export const ID_PATTERN = /^[a-z][a-z0-9_-]*$/;

export interface Column {
  id: string;
  title: string;
  kind: ColumnKind;
}
export interface Row {
  id: string;
  cells: Record<string, string>;
}
export interface TableOptions {
  sort?: { col: string; dir: SortDir };
  highlight?: string;
  hidden: string[];
  open?: { row: string; steps: string[] };
}
export interface TableView {
  view: 'table';
  id: string;
  title: string;
  columns: Column[];
  rows: Row[];
  options: TableOptions;
}

export interface GraphNode {
  id: string;
  title: string;
  one_line: string;
  short: string;
  svg?: string;
}
export interface Edge {
  from: string;
  to: string;
  kind: string;
}
export interface Tour {
  id: string;
  title: string;
  stops: string[];
}
export interface GraphView {
  view: 'graph';
  id: string;
  title: string;
  nodes: GraphNode[];
  edges: Edge[];
  tours: Tour[];
}

export type ParamValue = number | string | boolean;
export interface Narration {
  id: string;
  time: number;
  text: string;
}
export interface Point {
  id: string;
  x: number;
  y: number;
  drag: Drag;
}
export interface SceneView {
  view: 'scene';
  id: string;
  preset: string;
  params: Record<string, ParamValue>;
  narration: Narration[];
  points: Point[];
}

export type View = TableView | GraphView | SceneView;
export type ViewKind = View['view'];

export function cloneView<T extends View>(view: T): T {
  return JSON.parse(JSON.stringify(view)) as T;
}

/** JSON with object keys sorted, so equal data gives equal text. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const o = value as Record<string, unknown>;
    const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

const edgeKey = (e: Edge): string => `${e.from}>${e.to}`;

/** Edge order carries no meaning, so equality ignores it. */
export function sameView(a: View, b: View): boolean {
  const canon = (v: View): unknown =>
    v.view === 'graph' ? { ...v, edges: [...v.edges].sort((x, y) => edgeKey(x).localeCompare(edgeKey(y))) } : v;
  return stableStringify(canon(a)) === stableStringify(canon(b));
}
