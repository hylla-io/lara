/** A small element tree: the page is built from it on the server, and the live compile box rebuilds it in the browser with createElement only. */
export interface El {
  tag: string;
  attrs: Record<string, string>;
  children: Node[];
}
export type Node = El | string;
type Child = Node | readonly Child[] | null | undefined | false;

export const SVG_NS = 'http://www.w3.org/2000/svg';

/** The only tags a tree may hold; anything else is refused when it is written out. */
export const HTML_TAGS: ReadonlySet<string> = new Set([
  'html', 'head', 'body', 'meta', 'title', 'link', 'script', 'header', 'main', 'footer', 'nav', 'section', 'article', 'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5',
  'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'a', 'pre', 'code', 'details', 'summary', 'figure', 'figcaption', 'table', 'caption', 'thead', 'tbody', 'tr', 'th', 'td',
  'button', 'label', 'select', 'option', 'textarea', 'strong', 'em', 'small', 'mark', 'blockquote', 'br', 'form',
]);
export const SVG_TAGS: ReadonlySet<string> = new Set(['svg', 'g', 'line', 'circle', 'rect', 'path', 'polygon', 'polyline', 'text', 'title', 'desc', 'defs', 'marker']);
/** Tags allowed in a tree that came back from the compile route: no script, link, meta or form parts. */
export const LIVE_TAGS: ReadonlySet<string> = new Set([...HTML_TAGS, ...SVG_TAGS].filter((t) => !['html', 'head', 'body', 'meta', 'title', 'link', 'script', 'a', 'button', 'select', 'option', 'textarea', 'form', 'label'].includes(t)));
const VOID: ReadonlySet<string> = new Set(['meta', 'link', 'br']);
const ATTR = /^[a-zA-Z][a-zA-Z0-9-]*(:[a-z]+)?$/;

/** An attribute name that may be written: no event handlers, no inline style. */
export const attrAllowed = (name: string): boolean => ATTR.test(name) && !name.toLowerCase().startsWith('on') && name.toLowerCase() !== 'style' && name.toLowerCase() !== 'srcdoc';

export function h(tag: string, attrs: Record<string, string | number | boolean | undefined> | null = null, ...children: Child[]): El {
  const a: Record<string, string> = {};
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v === undefined || v === false) continue;
    a[k] = v === true ? '' : String(v);
  }
  const out: Node[] = [];
  const add = (c: Child): void => {
    if (c === null || c === undefined || c === false) return;
    if (Array.isArray(c)) for (const x of c as readonly Child[]) add(x);
    else out.push(c as Node);
  };
  for (const c of children) add(c);
  return { tag, attrs: a, children: out };
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Writes a tree as HTML; every text and attribute value is escaped, and an unknown tag or attribute throws. */
export function toHtml(n: Node): string {
  if (typeof n === 'string') return escapeHtml(n);
  if (!HTML_TAGS.has(n.tag) && !SVG_TAGS.has(n.tag)) throw new Error(`tag "${n.tag}" is not allowed`);
  const attrs = Object.entries(n.attrs)
    .map(([k, v]) => {
      if (!attrAllowed(k)) throw new Error(`attribute "${k}" is not allowed`);
      return v === '' ? ` ${k}` : ` ${k}="${escapeHtml(v)}"`;
    })
    .join('');
  if (VOID.has(n.tag)) return `<${n.tag}${attrs}>`;
  if (n.tag === 'script' && n.children.length > 0) throw new Error('a script takes no inline text');
  return `<${n.tag}${attrs}>${n.children.map(toHtml).join('')}</${n.tag}>`;
}

/** Plain text of a tree, for tests and labels. */
export const textOf = (n: Node): string => (typeof n === 'string' ? n : n.children.map(textOf).join(''));

const CONTROL_NAMES: Record<string, string> = { '\t': 'TAB', '\f': 'FORM FEED', '\b': 'BACKSPACE', '\n': 'NEW LINE', '\r': 'RETURN' };
const CONTROL_ANY = /[\x00-\x08\x0b-\x1f]|\t/g;

/** Name of a control character, as shown to the reader. */
export const controlName = (c: string): string => CONTROL_NAMES[c] ?? `U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;

/** Text with every control character but a plain line break made visible as a marked label. */
export function visible(s: string, keepNewlines = true): Node[] {
  const re = keepNewlines ? CONTROL_ANY : /[\x00-\x1f]/g;
  const out: Node[] = [];
  let last = 0;
  for (const m of s.matchAll(re)) {
    if (m.index > last) out.push(s.slice(last, m.index));
    out.push(h('mark', { class: 'ctl', title: `a ${controlName(m[0])} character, not a backslash` }, `[${controlName(m[0])}]`));
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push(s.slice(last));
  return out;
}
