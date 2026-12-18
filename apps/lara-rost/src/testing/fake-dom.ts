/** A small hand-written stand-in for the few DOM parts the pages' scripts touch; enough selectors for them, no more. */

export class FakeEl {
  readonly attrs = new Map<string, string>();
  readonly classes = new Set<string>();
  readonly children: FakeEl[] = [];
  parent: FakeEl | null = null;
  textContent = "";
  hidden = false;
  open = false;
  disabled = false;
  value = "";
  /** Calls that would move the page or focus; a press must make none. */
  moves: string[] = [];
  readonly listeners = new Map<string, ((e?: unknown) => void)[]>();
  readonly style = { transform: "" };
  constructor(readonly tagName = "DIV", attrs: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(attrs)) this.attrs.set(k, v);
  }
  readonly classList = {
    add: (c: string) => void this.classes.add(c),
    remove: (c: string) => void this.classes.delete(c),
    contains: (c: string) => this.classes.has(c),
  };
  get className(): string {
    return [...this.classes].join(" ");
  }
  set className(value: string) {
    this.classes.clear();
    for (const c of value.split(/\s+/)) if (c !== "") this.classes.add(c);
  }
  get firstElementChild(): FakeEl | null {
    return this.children[0] ?? null;
  }
  append(...kids: FakeEl[]): this {
    for (const k of kids) {
      k.parent = this;
      this.children.push(k);
    }
    return this;
  }
  remove(): void {
    if (this.parent === null) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  replaceChildren(...kids: FakeEl[]): void {
    for (const k of [...this.children]) k.remove();
    this.append(...kids);
  }
  cloneNode(deep: boolean): FakeEl {
    const copy = new FakeEl(this.tagName, Object.fromEntries(this.attrs));
    for (const c of this.classes) copy.classes.add(c);
    copy.textContent = this.textContent;
    copy.hidden = this.hidden;
    if (deep) copy.append(...this.children.map((k) => k.cloneNode(true)));
    return copy;
  }
  appendChild(k: FakeEl): FakeEl {
    k.remove();
    this.append(k);
    return k;
  }
  insertBefore(k: FakeEl, ref: FakeEl): FakeEl {
    k.remove();
    const at = this.children.indexOf(ref);
    k.parent = this;
    this.children.splice(at < 0 ? this.children.length : at, 0, k);
    return k;
  }
  getAttribute(k: string): string | null {
    if (k === "hidden") return this.hidden ? "" : null;
    return this.attrs.get(k) ?? null;
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  removeAttribute(k: string): void {
    this.attrs.delete(k);
  }
  addEventListener(type: string, l: (e?: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), l]);
  }
  fire(type: string, e?: unknown): void {
    for (const l of this.listeners.get(type) ?? []) l(e);
  }
  focus(): void {
    this.moves.push("focus");
  }
  scrollIntoView(): void {
    this.moves.push("scrollIntoView");
  }
  all(): FakeEl[] {
    return this.children.flatMap((k) => [k, ...k.all()]);
  }
  /** Supports: tag, #id, .class, [attr], [attr=value], :not([hidden]), joined without spaces; one descendant step by space. */
  querySelectorAll(selector: string): FakeEl[] {
    const parts = selector.trim().split(/\s+/);
    let found: FakeEl[] = [this];
    for (const part of parts) found = [...new Set(found.flatMap((f) => f.all().filter((e) => e.matches(part))))];
    return found;
  }
  querySelector(selector: string): FakeEl | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  matches(part: string): boolean {
    const tag = /^[a-z]+/i.exec(part)?.[0];
    if (tag !== undefined && tag.toUpperCase() !== this.tagName) return false;
    for (const m of part.matchAll(/#([\w-]+)|\.([\w-]+)|:not\(\[hidden\]\)|\[([\w-]+)(?:=([^\]]+))?\]/g)) {
      if (m[0] === ":not([hidden])") {
        if (this.hidden) return false;
      } else if (m[1] !== undefined) {
        if (this.attrs.get("id") !== m[1]) return false;
      } else if (m[2] !== undefined) {
        if (!this.classes.has(m[2])) return false;
      } else if (m[3] !== undefined) {
        const v = m[3] === "hidden" ? (this.hidden ? "" : undefined) : this.attrs.get(m[3]);
        if (v === undefined) return false;
        if (m[4] !== undefined && v !== m[4].replace(/^"|"$/g, "")) return false;
      }
    }
    return true;
  }
  closest(selector: string): FakeEl | null {
    for (let e: FakeEl | null = this; e !== null; e = e.parent) if (e.matches(selector)) return e;
    return null;
  }
}

/** A row of a voice list: li.v-row[data-voice][data-order][data-filter] with a name and the given buttons. */
export function fakeRow(voice: string, filter: string, order: number, buttons: FakeEl[] = []): FakeEl {
  const li = new FakeEl("LI", { "data-voice": voice, "data-order": String(order), "data-filter": filter });
  li.className = "h-row v-row";
  li.append(new FakeEl("SPAN"), new FakeEl("DIV").append(...buttons));
  return li;
}
