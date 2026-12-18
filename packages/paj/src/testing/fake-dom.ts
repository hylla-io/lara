/**
 * A tiny DOM for tests, with just what the renderers and the mount use.
 * Not exported from the package. Tests cast it to DOM types at the boundary.
 */

type Handler = (e: FakeEvent) => void;

export interface FakeEvent {
  readonly type: string;
  readonly target: FakeElement;
  key?: string;
  matches?: boolean;
  defaultPrevented: boolean;
  preventDefault(): void;
}

export class FakeTarget {
  private readonly handlers = new Map<string, Set<Handler>>();
  addEventListener(type: string, h: Handler): void {
    let set = this.handlers.get(type);
    if (set === undefined) {
      set = new Set();
      this.handlers.set(type, set);
    }
    set.add(h);
  }
  removeEventListener(type: string, h: Handler): void {
    this.handlers.get(type)?.delete(h);
  }
  listenerCount(): number {
    let n = 0;
    for (const s of this.handlers.values()) n += s.size;
    return n;
  }
  protected fire(e: FakeEvent): void {
    for (const h of this.handlers.get(e.type) ?? []) h(e);
  }
}

export class FakeElement extends FakeTarget {
  readonly tagName: string;
  readonly attrs = new Map<string, string>();
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  hidden = false;
  private text = "";
  /** Counts attribute writes, so tests can see in-place updates. */
  writes = 0;
  constructor(
    readonly ownerDocument: FakeDocument,
    tag: string,
    readonly namespaceURI: string | null,
  ) {
    super();
    this.tagName = tag.toUpperCase();
  }
  setAttribute(k: string, v: string): void {
    this.writes += 1;
    this.ownerDocument.counts.attr += 1;
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string): void {
    this.ownerDocument.counts.attr += 1;
    this.attrs.delete(k);
  }
  get value(): string {
    return this.attrs.get("value") ?? "";
  }
  set value(v: string) {
    this.ownerDocument.counts.attr += 1;
    this.attrs.set("value", v);
  }
  get textContent(): string {
    return this.children.length > 0 ? this.children.map((c) => c.textContent).join("") : this.text;
  }
  set textContent(v: string | null) {
    this.ownerDocument.counts.text += 1;
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.text = v ?? "";
  }
  get nextSibling(): FakeElement | null {
    const p = this.parentNode;
    if (p === null) return null;
    return p.children[p.children.indexOf(this) + 1] ?? null;
  }
  appendChild(c: FakeElement): FakeElement {
    return this.insertBefore(c, null);
  }
  append(...cs: FakeElement[]): void {
    for (const c of cs) this.appendChild(c);
  }
  insertBefore(c: FakeElement, ref: FakeElement | null): FakeElement {
    this.ownerDocument.counts.tree += 1;
    if (c.parentNode !== null) c.parentNode.removeChild(c);
    const i = ref === null ? this.children.length : this.children.indexOf(ref);
    if (i < 0) throw new Error("ref is not a child");
    this.children.splice(i, 0, c);
    c.parentNode = this;
    return c;
  }
  removeChild(c: FakeElement): FakeElement {
    const i = this.children.indexOf(c);
    if (i < 0) throw new Error("not a child");
    this.children.splice(i, 1);
    c.parentNode = null;
    return c;
  }
  replaceChildren(): void {
    this.textContent = "";
  }
  /** Supports only "[attr]" selectors. */
  closest(selector: string): FakeElement | null {
    const m = /^\[([\w-]+)\]$/.exec(selector);
    if (m === null) throw new Error("fake closest: unsupported selector " + selector);
    const name = m[1] ?? "";
    let e: FakeElement | null = this;
    while (e !== null && !e.attrs.has(name)) e = e.parentNode;
    return e;
  }
  /** This element and everything under it as text, attributes sorted, for comparing pictures. */
  serialize(): string {
    const attrs = [...this.attrs.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => k + '="' + v + '"').join(" ");
    const inner = this.children.length > 0 ? this.children.map((c) => c.serialize()).join("") : this.text;
    return "<" + this.tagName + " " + attrs + ">" + inner + "</" + this.tagName + ">";
  }
  /** Depth-first search by tag name, or by an attribute's value. */
  find(test: (e: FakeElement) => boolean): FakeElement | null {
    for (const c of this.children) {
      if (test(c)) return c;
      const r = c.find(test);
      if (r !== null) return r;
    }
    return null;
  }
  dispatch(type: string, extra: Partial<FakeEvent> = {}, from: FakeElement = this): FakeEvent {
    const e: FakeEvent = {
      type,
      target: from,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...extra,
    };
    let node: FakeElement | null = this;
    while (node !== null) {
      node.fire(e);
      node = node.parentNode;
    }
    return e;
  }
}

/** Every write any element of a document took, so tests can count DOM work per frame. */
export interface WriteCounts {
  attr: number;
  text: number;
  /** Insertions and moves. */
  tree: number;
}

export class FakeDocument {
  readonly counts: WriteCounts = { attr: 0, text: 0, tree: 0 };
  /** The counts so far, and a reset to zero. */
  takeCounts(): WriteCounts {
    const c = { ...this.counts };
    this.counts.attr = 0;
    this.counts.text = 0;
    this.counts.tree = 0;
    return c;
  }
  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag, null);
  }
  createElementNS(ns: string, tag: string): FakeElement {
    return new FakeElement(this, tag, ns);
  }
  /** A text node, as an element named #text that holds only its text. */
  createTextNode(text: string): FakeElement {
    const t = new FakeElement(this, "#text", null);
    t.textContent = text;
    return t;
  }
}

export class FakeMediaQuery extends FakeTarget {
  constructor(public matches: boolean) {
    super();
  }
  change(matches: boolean): void {
    this.matches = matches;
    this.fire({ type: "change", matches, target: null as unknown as FakeElement, defaultPrevented: false, preventDefault() {} });
  }
}
