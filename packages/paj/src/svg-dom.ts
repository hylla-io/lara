/**
 * Shape records to live SVG elements. Elements are keyed by shape.key and
 * updated in place between frames: only changed attributes are written, and
 * no innerHTML is ever set, so text can never become markup.
 */
import type { Shape } from "./shapes.ts";
import { shapeToNode, type SvgNode } from "./svg-node.ts";

export const SVG_NS = "http://www.w3.org/2000/svg";

export interface SvgDomRenderer {
  /** Makes the container's children match the shapes, in order. */
  update(shapes: readonly Shape[]): void;
  /** Removes every element this renderer made. */
  clear(): void;
  /** How many elements are live; for tests and diagnostics. */
  readonly size: number;
}

interface Entry {
  readonly el: Element;
  readonly tag: SvgNode["tag"];
  attrs: Readonly<Record<string, string>>;
  text: string | null;
}

export interface SvgDomRendererOptions {
  /** The svg or g element the shapes are drawn into. The renderer owns its children. */
  readonly container: Element;
  /** Defaults to the container's ownerDocument. */
  readonly document?: Document;
}

export function createSvgDomRenderer(options: SvgDomRendererOptions): SvgDomRenderer {
  const { container } = options;
  const doc = options.document ?? container.ownerDocument;
  let live = new Map<string, Entry>();

  const make = (node: SvgNode): Entry => {
    const el = doc.createElementNS(SVG_NS, node.tag);
    for (const [k, v] of Object.entries(node.attrs)) el.setAttribute(k, v);
    if (node.text !== null) el.textContent = node.text;
    return { el, tag: node.tag, attrs: node.attrs, text: node.text };
  };

  const patch = (entry: Entry, node: SvgNode): void => {
    const old = entry.attrs;
    for (const [k, v] of Object.entries(node.attrs)) if (old[k] !== v) entry.el.setAttribute(k, v);
    for (const k of Object.keys(old)) if (!(k in node.attrs)) entry.el.removeAttribute(k);
    if (node.text !== entry.text) entry.el.textContent = node.text ?? "";
    entry.attrs = node.attrs;
    entry.text = node.text;
  };

  return {
    update(shapes) {
      const seen = new Set<string>();
      for (const shape of shapes) {
        if (seen.has(shape.key)) throw new Error("paj: two shapes share the key " + JSON.stringify(shape.key));
        seen.add(shape.key);
      }
      const next = new Map<string, Entry>();
      const order: Element[] = [];
      for (const shape of shapes) {
        const node = shapeToNode(shape);
        const prior = live.get(shape.key);
        let entry: Entry;
        if (prior !== undefined && prior.tag === node.tag) {
          patch(prior, node);
          entry = prior;
        } else {
          entry = make(node);
        }
        next.set(shape.key, entry);
        order.push(entry.el);
      }
      for (const [key, entry] of live) {
        if (next.get(key) !== entry && entry.el.parentNode === container) container.removeChild(entry.el);
      }
      // Walk from the end so each element is placed before its already-placed successor.
      let after: Element | null = null;
      for (let i = order.length - 1; i >= 0; i -= 1) {
        const el = order[i];
        if (el === undefined) continue;
        if (el.parentNode !== container || el.nextSibling !== after) container.insertBefore(el, after);
        after = el;
      }
      live = next;
    },
    clear() {
      for (const entry of live.values()) if (entry.el.parentNode === container) container.removeChild(entry.el);
      live = new Map();
    },
    get size() {
      return live.size;
    },
  };
}
