/**
 * A small, tolerant XML reader for OpenStax's CNXML modules and collection files: elements,
 * attributes, text, comments, CDATA and the common entities. Not a validating parser: a stray
 * closing tag is skipped, an element left open is closed at the end, and an unknown entity is
 * kept as written (and counted), so a fault in one module never loses the rest of it.
 */

export interface XmlElement {
  /** The name as written, prefix included ("m:mi"). */
  name: string;
  /** The name without its prefix ("mi"). */
  local: string;
  attrs: Readonly<Record<string, string>>;
  children: XmlNode[];
}
export type XmlNode = XmlElement | string;

export const isElement = (n: XmlNode | undefined): n is XmlElement => typeof n === "object" && n !== null;

const NAMED: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };

/** Entities decoded; an unknown named entity stays as written and is counted in unknown. */
export function decodeEntities(text: string, unknown?: Map<string, number>): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/giu, (whole, name: string) => {
    if (/^#x/iu.test(name)) return safeChar(Number.parseInt(name.slice(2), 16), whole);
    if (name.startsWith("#")) return safeChar(Number.parseInt(name.slice(1), 10), whole);
    const v = NAMED[name];
    if (v !== undefined) return v;
    unknown?.set(whole, (unknown.get(whole) ?? 0) + 1);
    return whole;
  });
}

function safeChar(code: number, fallback: string): string {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : fallback;
}

const localOf = (name: string): string => name.slice(name.indexOf(":") + 1);

const ATTR = /([^\s=\/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu;

/** Parses a document into its root's children under a synthetic root named "#document". */
export function parseXml(text: string, unknownEntities?: Map<string, number>): XmlElement {
  const root: XmlElement = { name: "#document", local: "#document", attrs: {}, children: [] };
  const stack: XmlElement[] = [root];
  const top = (): XmlElement => stack[stack.length - 1]!;
  let i = 0;
  const pushText = (t: string): void => {
    if (t === "") return;
    const kids = top().children;
    const last = kids[kids.length - 1];
    if (typeof last === "string") kids[kids.length - 1] = last + t;
    else kids.push(t);
  };
  while (i < text.length) {
    const lt = text.indexOf("<", i);
    if (lt < 0) {
      pushText(decodeEntities(text.slice(i), unknownEntities));
      break;
    }
    if (lt > i) pushText(decodeEntities(text.slice(i, lt), unknownEntities));
    if (text.startsWith("<!--", lt)) {
      const end = text.indexOf("-->", lt + 4);
      i = end < 0 ? text.length : end + 3;
      continue;
    }
    if (text.startsWith("<![CDATA[", lt)) {
      const end = text.indexOf("]]>", lt + 9);
      pushText(text.slice(lt + 9, end < 0 ? text.length : end));
      i = end < 0 ? text.length : end + 3;
      continue;
    }
    if (text.startsWith("<?", lt) || text.startsWith("<!", lt)) {
      const end = text.indexOf(">", lt + 2);
      i = end < 0 ? text.length : end + 1;
      continue;
    }
    // A tag: find its end outside quoted attribute values.
    let j = lt + 1;
    let quote = "";
    for (; j < text.length; j++) {
      const ch = text[j]!;
      if (quote !== "") {
        if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === ">") break;
    }
    const raw = text.slice(lt + 1, j);
    i = j + 1;
    if (raw.startsWith("/")) {
      const name = raw.slice(1).trim();
      // Close up to the matching open element; a closing tag with no open match is skipped.
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k]!.name === name) {
          stack.length = k;
          break;
        }
      }
      continue;
    }
    const selfClosing = raw.endsWith("/");
    const body = selfClosing ? raw.slice(0, -1) : raw;
    const nameEnd = body.search(/[\s]/u);
    const name = nameEnd < 0 ? body : body.slice(0, nameEnd);
    const attrs: Record<string, string> = {};
    if (nameEnd >= 0) {
      for (const m of body.slice(nameEnd).matchAll(ATTR)) attrs[m[1]!] = decodeEntities(m[2] ?? m[3] ?? "", unknownEntities);
    }
    const el: XmlElement = { name, local: localOf(name), attrs, children: [] };
    top().children.push(el);
    if (!selfClosing) stack.push(el);
  }
  return root;
}

/** Child elements, optionally only those of a local name. */
export function kids(el: XmlElement, local?: string): XmlElement[] {
  return el.children.filter((c): c is XmlElement => isElement(c) && (local === undefined || c.local === local));
}

/** The first descendant (depth first) of a local name. */
export function first(el: XmlElement, local: string): XmlElement | undefined {
  for (const c of el.children) {
    if (!isElement(c)) continue;
    if (c.local === local) return c;
    const f = first(c, local);
    if (f !== undefined) return f;
  }
  return undefined;
}

/** Every descendant of a local name, in document order. */
export function all(el: XmlElement, local: string, out: XmlElement[] = []): XmlElement[] {
  for (const c of el.children) {
    if (!isElement(c)) continue;
    if (c.local === local) out.push(c);
    all(c, local, out);
  }
  return out;
}

/** The text of an element and everything in it. */
export function textOf(n: XmlNode): string {
  return typeof n === "string" ? n : n.children.map(textOf).join("");
}

/** The class attribute as a set of words. */
export function classes(el: XmlElement): Set<string> {
  return new Set((el.attrs.class ?? "").split(/\s+/u).filter((c) => c !== ""));
}
