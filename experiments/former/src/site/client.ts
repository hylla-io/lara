// Runs in the browser. Builds model-made trees with createElement and textContent only; never sets HTML.
import { attrAllowed, LIVE_TAGS, SVG_NS, SVG_TAGS, type Node } from './html.ts';

/** Builds a tree from the compile route; an unknown tag or attribute is dropped, not written. */
export function build(n: Node, doc: Document): globalThis.Node {
  if (typeof n === 'string') return doc.createTextNode(n);
  if (typeof n !== 'object' || n === null || typeof n.tag !== 'string' || !LIVE_TAGS.has(n.tag)) return doc.createTextNode('');
  const el = SVG_TAGS.has(n.tag) ? doc.createElementNS(SVG_NS, n.tag) : doc.createElement(n.tag);
  for (const [k, v] of Object.entries(n.attrs ?? {})) {
    if (typeof v === 'string' && attrAllowed(k) && k !== 'href' && k !== 'xlink:href') el.setAttribute(k, v);
  }
  for (const c of Array.isArray(n.children) ? n.children : []) el.appendChild(build(c, doc));
  return el;
}

function stepper(root: HTMLElement): void {
  const steps = [...root.querySelectorAll<HTMLElement>('[data-step]')];
  const controls = root.querySelector<HTMLElement>('.step-controls');
  const prev = root.querySelector<HTMLButtonElement>('[data-prev]');
  const next = root.querySelector<HTMLButtonElement>('[data-next]');
  const status = root.querySelector<HTMLElement>('.step-status');
  if (!controls || !prev || !next || !status || steps.length === 0) return;
  let at = 0;
  const show = (): void => {
    steps.forEach((s, i) => (s.hidden = i !== at));
    prev.disabled = at === 0;
    next.disabled = at === steps.length - 1;
    status.textContent = `Edit ${at + 1} of ${steps.length}`;
  };
  prev.addEventListener('click', () => {
    at = Math.max(0, at - 1);
    show();
  });
  next.addEventListener('click', () => {
    at = Math.min(steps.length - 1, at + 1);
    show();
  });
  controls.hidden = false;
  show();
}

type Reply = { ok: true; tree: Node; warnings: string[] } | { ok: false; error: string };

function compileBox(root: HTMLElement): void {
  const form = root.dataset.compile ?? '';
  const select = root.querySelector('select');
  const area = root.querySelector('textarea');
  const out = root.querySelector<HTMLElement>('.out');
  if (!select || !area || !out) return;
  let timer: number | undefined;
  let inFlight: AbortController | null = null;
  const say = (text: string, cls: string): void => {
    const p = document.createElement('p');
    p.className = cls;
    p.textContent = text;
    out.replaceChildren(p);
  };
  const run = async (): Promise<void> => {
    inFlight?.abort();
    const ctl = new AbortController();
    inFlight = ctl;
    try {
      const res = await fetch('/compile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ form, target: select.value, text: area.value }), signal: ctl.signal });
      const r = (await res.json()) as Reply;
      if (ctl.signal.aborted) return;
      if (!r.ok) return say(`The checker says: ${r.error}`, 'error');
      const parts: globalThis.Node[] = r.warnings.map((w) => {
        const p = document.createElement('p');
        p.className = 'warn';
        p.textContent = `Passed, but: ${w}`;
        return p;
      });
      out.replaceChildren(...parts, build(r.tree, document));
    } catch (e) {
      if (!ctl.signal.aborted) say(`Could not reach the server: ${String(e)}`, 'error');
    }
  };
  const soon = (): void => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => void run(), 350);
  };
  area.addEventListener('input', soon);
  select.addEventListener('change', () => {
    area.value = select.selectedOptions[0]?.dataset.starter ?? '';
    void run();
  });
  void run();
}

if (typeof document !== 'undefined') {
  document.querySelectorAll<HTMLElement>('[data-stepper]').forEach(stepper);
  document.querySelectorAll<HTMLElement>('[data-compile]').forEach(compileBox);
}
