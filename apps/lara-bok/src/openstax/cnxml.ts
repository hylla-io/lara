/**
 * OpenStax CNXML to the text the course pipeline reads. A book is a collection file (its
 * chapters as subcollections of modules) and one CNXML module per section. Out come Markdown
 * ("#" a chapter, "##" a section, "###" a part of it), the mathematics as LaTeX between $ signs,
 * and every numbered item (example, Try It, checkpoint, exercise) as data with its number as the
 * book prints it. CNXML numbers nothing, so the numbers follow each book's printed rule:
 *
 * - "precalculus" (Precalculus 2e and its siblings): examples, Try Its, figures, tables and the
 *   section exercises count again in each section (module); a chapter's review exercises and its
 *   practice test each count from 1.
 * - "calculus" (Calculus Volumes 1 to 3): examples, checkpoints, figures and tables count in the
 *   chapter, printed chapter.n; the exercises count through the whole chapter, its section
 *   exercises and then its review exercises, with no restart.
 *
 * Elements not handled have their content kept and their name counted; MathML goes through
 * mathml.ts, which counts what it cannot convert.
 */
import { type FigureBlock, isFigureFile } from "karta";
import { addTally, mathToLatex, newTally, type Tally } from "./mathml.ts";
import { edgeBrackets, tidyLatex } from "./math-edges.ts";
import { endGroups } from "./groups.ts";
import { classes, first, isElement, kids, parseXml, textOf, type XmlElement, type XmlNode } from "./xml.ts";

export const BOOK_STYLES = ["precalculus", "calculus"] as const;
export type BookStyle = (typeof BOOK_STYLES)[number];

export const ITEM_KINDS = ["example", "try-it", "checkpoint", "exercise"] as const;
export type ItemKind = (typeof ITEM_KINDS)[number];
/** Where an exercise sits: in a section's text, its exercises, the chapter's review exercises or its practice test. */
export type ItemPart = "body" | "section-exercises" | "review-exercises" | "practice-test";

/** One numbered item of the book, with its statement in Markdown and LaTeX. */
export interface SourceItem {
  chapter: number;
  chapterTitle: string;
  /** "1.1"; absent for an item outside a numbered section. */
  section?: string;
  sectionTitle?: string;
  part: ItemPart;
  kind: ItemKind;
  /** The number as printed: "54", "1.12", "3" (Try It #3), "7" (Example 7). */
  number: string;
  /** The label as printed: "54", "Example 1.12", "Checkpoint 1.12", "Try It #3". */
  label: string;
  /** The instruction the book prints before a group of exercises ("For the following exercises, ..."). */
  instruction?: string;
  statement: string;
  /** The title the book gives the item ("Finding Domain and Range"), when it gives one. */
  title?: string;
  /** The book's hint, when it gives one. */
  hint?: string;
  /** The book's answer or worked solution, when the source holds one. */
  answer?: string;
  /**
   * The book's figures its texts show, each where it stands as a line "![alt](../media/<file>)" (FIGURE_REF): a
   * figure inside the item, one its words name ("Figure 3", a link) from the section's text, and one printed under
   * its group's instruction. Each by its media file, with the book's alt text, caption and number.
   */
  figures?: FigureBlock[];
  /** The CNXML module and element the item comes from. */
  module: string;
  id?: string;
}

export interface ConvertStats {
  chapters: number;
  modules: number;
  items: Record<ItemKind, number>;
  /** Math elements read, and what mathml.ts could not convert exactly. */
  maths: number;
  tally: Tally;
  /** CNXML elements with no rule here: their content is kept, their name counted. */
  unhandled: Map<string, number>;
  /** Modules the collection lists that could not be read. */
  missing: string[];
  /** Sections left out as another edition's (coreq-skills). */
  otherEdition: number;
  /** Figures kept as pictures (their media files), items that show one, and pictures left as words (in a table, or with no file). */
  figures: { files: number; items: number; words: number };
}

export interface ConvertedBook {
  title: string;
  licence: { url: string; name: string };
  markdown: string;
  items: SourceItem[];
  stats: ConvertStats;
}

export interface ConvertInput {
  /** The collection XML. */
  collection: string;
  /** A module's CNXML by its id ("m49301"), or null when it is not there. */
  module(id: string): string | null;
  style: BookStyle;
  /** Lines put before the book, such as its attribution. */
  preamble?: readonly string[];
}

interface Chapter {
  number: number;
  title: string;
  modules: { id: string; doc: XmlElement }[];
}

const clean = (s: string): string => s.replace(/\s+/gu, " ").trim();
/** A dollar sign of the text ("$10,000") written \$, so it never opens mathematics. */
const escapeDollars = (s: string): string => s.replace(/\$/gu, "\\$");
/** Sections of another edition that shares these modules (College Algebra with Corequisite Support): not in this book's print. */
const OTHER_EDITION = new Set(["coreq-skills"]);
const otherEdition = (el: XmlElement): boolean => [...classes(el)].some((c) => OTHER_EDITION.has(c));
const elementKids = (el: XmlElement): XmlElement[] => el.children.filter(isElement);

/** The book's chapters, front matter and back matter from its collection. */
function readCollection(text: string): { title: string; licence: { url: string; name: string }; front: string[]; chapters: { title: string; modules: string[] }[]; back: string[] } {
  const col = parseXml(text);
  const meta = first(col, "metadata");
  const title = clean(textOf(meta ? (kids(meta, "title")[0] ?? "") : ""));
  const lic = meta ? kids(meta, "license")[0] : undefined;
  const content = first(col, "content");
  const front: string[] = [];
  const back: string[] = [];
  const chapters: { title: string; modules: string[] }[] = [];
  const moduleIds = (el: XmlElement): string[] => {
    const out: string[] = [];
    const walk = (e: XmlElement): void => {
      for (const k of elementKids(e)) {
        if (k.local === "module" && k.attrs.document !== undefined) out.push(k.attrs.document);
        else walk(k);
      }
    };
    walk(el);
    return out;
  };
  const visit = (el: XmlElement): void => {
    for (const k of elementKids(el)) {
      if (k.local === "module" && k.attrs.document !== undefined) (chapters.length === 0 ? front : back).push(k.attrs.document);
      else if (k.local === "subcollection") {
        const inner = first(k, "content");
        // A unit holding chapters: its subcollections are the chapters.
        if (inner !== undefined && kids(inner, "subcollection").length > 0) visit(inner);
        else chapters.push({ title: clean(textOf(kids(k, "title")[0] ?? "")), modules: moduleIds(k) });
      }
    }
  };
  if (content !== undefined) visit(content);
  return { title, licence: { url: lic?.attrs.url ?? "", name: clean(lic ? textOf(lic) : "") }, front, chapters, back };
}

/**
 * A figure in a text: a line of its own in Markdown's image form, the media file as the book's media folder names it,
 * the alt text without brackets, backslashes or dollar signs (the item's figures hold the book's own words).
 */
export const FIGURE_REF = /!\[([^\]\n]*)\]\(\.\.\/media\/([A-Za-z0-9._-]+)\)/gu;
export const figureRef = (f: Pick<FigureBlock, "file" | "alt">): string => "![" + f.alt.replace(/[[\]\\$]/gu, " ").replace(/\s+/gu, " ").trim() + "](../media/" + f.file + ")";
/** The media files a text's figure lines name, in order. */
export const figureFiles = (text: string): string[] => [...text.matchAll(FIGURE_REF)].map((m) => m[2]!);
/** A text without its figure lines. */
export const withoutFigureRefs = (text: string): string => text.replace(FIGURE_REF, " ");

/** Numbers and labels of the book's elements, by element and by id, so links can say "Figure 7". */
interface Labels {
  byElement: Map<XmlElement, { kind: ItemKind | "figure" | "table" | "equation"; number: string; label: string }>;
  /** Labels by module and id: ids repeat across modules, so a link is read in its own module first. */
  byId: Map<string, Map<string, string>>;
  /** Labels by id over the whole book, only for ids that occur once. */
  unique: Map<string, string | null>;
  /** Figure elements by module and id, by module and label ("Figure 3"), and by chapter and label (a calculus book's "Figure 2.14"). */
  figureById: Map<string, Map<string, XmlElement>>;
  figureByLabel: Map<string, Map<string, XmlElement>>;
  chapterFigures: Map<number, Map<string, XmlElement>>;
}

/** A link's label: in its own module, else by an id the book uses once. */
function labelOf(labels: Labels, module: string, id: string): string | undefined {
  return labels.byId.get(module)?.get(id) ?? labels.unique.get(id) ?? undefined;
}

const isIntro = (doc: XmlElement): boolean => classes(doc).has("introduction");
const EXERCISE_PARTS: Readonly<Record<string, ItemPart>> = { "section-exercises": "section-exercises", "review-exercises": "review-exercises", "practice-test": "practice-test" };
const UNNUMBERED = (el: XmlElement): boolean => {
  const c = classes(el);
  return c.has("unnumbered") || c.has("splash");
};
const isTry = (el: XmlElement): boolean => el.local === "note" && classes(el).has("try");
const isCheckpoint = (el: XmlElement): boolean => el.local === "note" && classes(el).has("checkpoint");

/** Walks the chapters in print order and numbers every example, Try It, checkpoint, exercise, figure and table by the book's rule. */
function numberBook(chapters: readonly Chapter[], style: BookStyle): Labels {
  const byElement: Labels["byElement"] = new Map();
  const byId: Labels["byId"] = new Map();
  const unique: Labels["unique"] = new Map();
  const figureById: Labels["figureById"] = new Map();
  const figureByLabel: Labels["figureByLabel"] = new Map();
  const chapterFigures: Labels["chapterFigures"] = new Map();
  const into = <K, V>(m: Map<K, Map<string, V>>, k: K, key: string, v: V): void => {
    const inner = m.get(k) ?? new Map<string, V>();
    m.set(k, inner);
    if (!inner.has(key)) inner.set(key, v);
  };
  const remember = (module: string, id: string, label: string, weak = false): void => {
    const m = byId.get(module) ?? new Map<string, string>();
    byId.set(module, m);
    if (weak && m.has(id)) return;
    m.set(id, label);
    unique.set(id, unique.has(id) && unique.get(id) !== label ? null : label);
  };
  for (const ch of chapters) {
    const chapterCount = { example: 0, checkpoint: 0, exercise: 0, figure: 0, table: 0, equation: 0 };
    let review = 0;
    let practice = 0;
    // The review exercises and the practice test number their own figures and tables (precalculus).
    const ownFigures = { review: { figure: 0, table: 0 }, practice: { figure: 0, table: 0 } };
    for (const { id: moduleId, doc } of ch.modules) {
      const local = { example: 0, try: 0, exercise: 0, figure: 0, table: 0, equation: 0 };
      const put = (el: XmlElement, kind: ItemKind | "figure" | "table" | "equation", number: string, label: string): void => {
        byElement.set(el, { kind, number, label });
        if (el.attrs.id !== undefined) remember(moduleId, el.attrs.id, label);
        if (kind === "figure") {
          into(figureByLabel, moduleId, label, el);
          into(chapterFigures, ch.number, label, el);
        }
      };
      const walk = (el: XmlElement, part: ItemPart): void => {
        for (const k of elementKids(el)) {
          if (otherEdition(k)) continue;
          if (k.local === "figure" && k.attrs.id !== undefined) into(figureById, moduleId, k.attrs.id, k);
          // A titled note, rule or section is linked by its title ("The Fundamental Theorem of Calculus, Part 2").
          const titled = kids(k, "title")[0];
          if (k.attrs.id !== undefined && titled !== undefined && k.local !== "example" && k.local !== "exercise") {
            const t = clean(textOf(titled));
            if (t !== "") remember(moduleId, k.attrs.id, t, true);
          }
          if (k.local === "equation" && !classes(k).has("unnumbered")) {
            if (style === "calculus") put(k, "equation", ch.number + "." + ++chapterCount.equation, "Equation " + ch.number + "." + chapterCount.equation);
            else put(k, "equation", String(++local.equation), "Equation " + local.equation);
          }
          const kp = k.local === "section" ? (Object.entries(EXERCISE_PARTS).find(([c]) => classes(k).has(c))?.[1] ?? part) : part;
          if (k.local === "section" && kp === "review-exercises" && part !== "review-exercises") {
            review = 0;
            ownFigures.review = { figure: 0, table: 0 };
          }
          if (k.local === "section" && kp === "practice-test" && part !== "practice-test") {
            practice = 0;
            ownFigures.practice = { figure: 0, table: 0 };
          }
          if (k.local === "example" && !UNNUMBERED(k)) {
            if (style === "calculus") put(k, "example", ch.number + "." + ++chapterCount.example, "Example " + ch.number + "." + chapterCount.example);
            else put(k, "example", String(++local.example), "Example " + local.example);
            walk(k, kp);
            continue;
          }
          if (isTry(k)) {
            const ex = kids(k, "exercise");
            for (const e of ex) {
              local.try++;
              put(e, "try-it", String(local.try), "Try It #" + local.try);
            }
            // Figures and tables inside a Try It are numbered with the section's.
            walk(k, kp);
            continue;
          }
          if (isCheckpoint(k)) {
            for (const e of kids(k, "exercise")) {
              chapterCount.checkpoint++;
              put(e, "checkpoint", ch.number + "." + chapterCount.checkpoint, "Checkpoint " + ch.number + "." + chapterCount.checkpoint);
            }
            walk(k, kp);
            continue;
          }
          if (k.local === "exercise" && kp !== "body") {
            let n: number;
            if (kp === "review-exercises") n = style === "calculus" ? ++chapterCount.exercise : ++review;
            else if (kp === "practice-test") n = ++practice;
            else n = style === "calculus" ? ++chapterCount.exercise : ++local.exercise;
            put(k, "exercise", String(n), String(n));
            walk(k, kp);
            continue;
          }
          if ((k.local === "figure" || k.local === "table") && !UNNUMBERED(k)) {
            const key = k.local as "figure" | "table";
            const name = key === "figure" ? "Figure " : "Table ";
            if (style === "calculus") put(k, key, ch.number + "." + ++chapterCount[key], name + ch.number + "." + chapterCount[key]);
            else if (kp === "review-exercises" || kp === "practice-test") {
              const own = ownFigures[kp === "review-exercises" ? "review" : "practice"];
              put(k, key, String(++own[key]), name + own[key]);
            } else put(k, key, String(++local[key]), name + local[key]);
          }
          walk(k, kp);
        }
      };
      const content = first(doc, "content");
      if (content !== undefined) walk(content, "body");
    }
  }
  return { byElement, byId, unique, figureById, figureByLabel, chapterFigures };
}

const ROMAN = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii", "xiii", "xiv", "xv", "xvi", "xvii", "xviii", "xix", "xx"];

function marker(list: XmlElement, i: number): string {
  // A list whose items print their own token (ⓐ, ⓑ) gets no other marker.
  const item = kids(list, "item")[i];
  const firstKid = item?.children.find((c) => !(typeof c === "string" && c.trim() === ""));
  if (classes(list).has("circled") || (isElement(firstKid) && firstKid.local === "span" && classes(firstKid).has("token"))) return "";
  if ((list.attrs["list-type"] ?? "bulleted") !== "enumerated") return "- ";
  const style = list.attrs["number-style"] ?? "arabic";
  if (style === "lower-alpha") return String.fromCharCode(97 + (i % 26)) + ". ";
  if (style === "upper-alpha") return String.fromCharCode(65 + (i % 26)) + ". ";
  if (style === "lower-roman") return (ROMAN[i] ?? String(i + 1)) + ". ";
  if (style === "upper-roman") return (ROMAN[i] ?? String(i + 1)).toUpperCase() + ". ";
  return "(" + (i + 1) + ") ";
}

/** The rendering of one book: its tallies and the link labels. */
class Renderer {
  readonly tally = newTally();
  maths = 0;
  readonly unhandled = new Map<string, number>();
  /** The module and chapter being rendered, for its links and the figures its words name. */
  module = "";
  chapter = 0;
  /** Every figure kept as a picture, by its media file (the first rendering of a file wins). */
  readonly figures = new Map<string, FigureBlock>();
  /** Pictures left as words: in a table cell, or with no media file that reads. */
  words = 0;
  /** What the text being rendered shows and names: figure elements drawn, figure elements linked. */
  private shown = new Set<XmlElement>();
  private named: XmlElement[] = [];
  /** Inside a table's cell a picture stays words: a cell holds text only. */
  private cell = 0;
  constructor(readonly labels: Labels, readonly titles: Map<string, string>) {}

  /** A figure element by a label its words print ("Figure 3"): in its module first, then in its chapter. */
  private figureByLabel(label: string): XmlElement | undefined {
    return this.labels.figureByLabel.get(this.module)?.get(label) ?? this.labels.chapterFigures.get(this.chapter)?.get(label);
  }

  /**
   * A text as fn renders it, then each figure its words name ("See Figure 3", a link to it) but do not show, drawn
   * on a line of its own after it: the exercise that says "Use Figure 3" brings Figure 3 from the section's text.
   */
  rendered(fn: () => string): string {
    const outerShown = this.shown;
    const outerNamed = this.named;
    this.shown = new Set();
    this.named = [];
    let text: string;
    const extra: string[] = [];
    try {
      text = fn();
      const want = [...this.named];
      for (const m of withoutFigureRefs(text).matchAll(/\bFigure\s+(\d+(?:\.\d+)?)\b/gu)) {
        const el = this.figureByLabel("Figure " + m[1]);
        if (el !== undefined) want.push(el);
      }
      for (const el of want) {
        if (this.shown.has(el)) continue;
        const drawn = this.block(el) ?? [];
        if (drawn.length > 0 && drawn.every((p) => figureFiles(p).length > 0)) extra.push(...drawn);
      }
    } finally {
      for (const el of this.shown) outerShown.add(el);
      outerNamed.push(...this.named);
      this.shown = outerShown;
      this.named = outerNamed;
    }
    return extra.length === 0 ? text : text + "\n" + extra.join("\n");
  }

  /** A media element's picture as a figure, or null when it names no media file that reads. */
  private mediaFigure(media: XmlElement, extra: { caption?: string; number?: string }): FigureBlock | null {
    const images = media.local === "image" ? [media] : kids(media, "image");
    const img = images.find((i) => i.attrs.for !== "pdf") ?? images[0];
    const src = img?.attrs.src ?? "";
    const file = src.slice(src.lastIndexOf("/") + 1);
    if (!isFigureFile(file)) return null;
    const alt = clean(media.attrs.alt ?? "");
    const f: FigureBlock = { kind: "figure", file, alt, ...extra };
    if (!this.figures.has(file)) this.figures.set(file, f);
    return f;
  }

  private count(name: string): void {
    this.unhandled.set(name, (this.unhandled.get(name) ?? 0) + 1);
  }

  math(el: XmlElement): { text: string; display: boolean } {
    this.maths++;
    const t = newTally();
    const { latex, display } = mathToLatex(el, t);
    addTally(this.tally, t);
    if (latex === "") return { text: "", display: false };
    if (display) return { text: "$$" + tidyLatex(latex) + "$$", display };
    // A bracket whose partner the book set in the words beside the formula goes out to those words.
    const e = edgeBrackets(tidyLatex(latex));
    return { text: e.before + "$" + e.latex + "$" + e.after, display };
  }

  /** Inline content as one line of text. */
  inline(nodes: readonly XmlNode[]): string {
    let out = "";
    for (const n of nodes) {
      if (typeof n === "string") {
        out += escapeDollars(n.replace(/\s+/gu, " "));
        continue;
      }
      out += this.inlineElement(n);
    }
    return out;
  }

  private inlineElement(el: XmlElement): string {
    switch (el.local) {
      case "math": {
        const m = this.math(el);
        return m.display ? " " + m.text + " " : m.text;
      }
      case "emphasis": case "term": case "span": case "foreign": case "cite": case "cite-title": case "code": case "quote": case "label": case "title":
        return this.inline(el.children);
      case "sup":
        return "^(" + clean(this.inline(el.children)) + ")";
      case "sub":
        return "_(" + clean(this.inline(el.children)) + ")";
      case "newline":
        return "\n";
      case "space":
        return " ";
      case "footnote":
        // A footnote is a source's address or a data credit: no part of a statement, and the credit line names the book.
        return "";
      case "link": {
        const fig = el.attrs["target-id"] !== undefined ? this.labels.figureById.get(el.attrs.document ?? this.module)?.get(el.attrs["target-id"]) : undefined;
        if (fig !== undefined) this.named.push(fig);
        const own = clean(this.inline(el.children));
        if (own !== "") return own;
        const target = el.attrs["target-id"];
        const label = target !== undefined ? labelOf(this.labels, el.attrs.document ?? this.module, target) : undefined;
        if (label !== undefined) return label;
        if (el.attrs.document !== undefined && this.titles.has(el.attrs.document)) return this.titles.get(el.attrs.document)!;
        return el.attrs.url ?? "(a link in the book)";
      }
      case "media": case "image":
        return this.mediaText(el);
      default:
        // A block inside a line: its text, flattened.
        return " " + this.blocks(el.children).join(" ") + " ";
    }
  }

  /** A picture in a line: on a line of its own as a figure; in a table's cell, or with no file, its words. */
  private mediaText(el: XmlElement): string {
    if (this.cell === 0) {
      const f = this.mediaFigure(el, {});
      if (f !== null) return "\n" + figureRef(f) + "\n";
    }
    this.words++;
    const media = el.local === "media" ? el : undefined;
    const alt = clean(media?.attrs.alt ?? "");
    return alt === "" ? "[image]" : "[image: " + alt + "]";
  }

  /** A figure as words, as before figures were kept: "[Figure 3: alt. caption]". */
  private figureWords(el: XmlElement): string[] {
    const label = this.labels.byElement.get(el)?.label ?? "Figure";
    const medias = kids(el, "media").map((m) => clean(m.attrs.alt ?? "")).filter((a) => a !== "");
    const caption = kids(el, "caption")[0];
    const cap = caption ? clean(this.inline(caption.children)) : "";
    const subs = kids(el, "subfigure").flatMap((s) => this.figureWords(s));
    this.words++;
    return ["[" + label + (medias.length > 0 ? ": " + medias.join("; ") : "") + (cap !== "" ? (medias.length > 0 ? ". " : ": ") + cap : "") + "]", ...subs];
  }

  /** A figure (or a subfigure) as its pictures, each a line of its own with its caption and number; words in a table's cell. */
  private figureBlock(el: XmlElement, number?: string): string[] {
    if (this.cell > 0) return this.figureWords(el);
    const l = this.labels.byElement.get(el);
    const num = l?.kind === "figure" ? l.number : number;
    const caption = kids(el, "caption")[0];
    const cap = caption ? clean(this.inline(caption.children)) : "";
    const out: string[] = [];
    for (const m of kids(el, "media")) {
      const f = this.mediaFigure(m, { ...(cap !== "" ? { caption: cap } : {}), ...(num !== undefined ? { number: num } : {}) });
      if (f !== null) out.push(figureRef(f));
      else {
        this.words++;
        const alt = clean(m.attrs.alt ?? "");
        out.push(alt === "" ? "[image]" : "[image: " + alt + "]");
      }
    }
    for (const sub of kids(el, "subfigure")) out.push(...this.figureBlock(sub, num));
    if (out.length === 0) return this.figureWords(el);
    this.shown.add(el);
    return out;
  }

  /** A table as Markdown rows: the header rows, a rule row, the body. A table with no header row starts with the rule. */
  private table(el: XmlElement): string[] {
    const label = this.labels.byElement.get(el)?.label;
    const title = kids(el, "title")[0] ?? kids(el, "caption")[0];
    // Rows as Markdown: the header rows, a rule row, the body. A table with no header row starts with the rule.
    const rows: string[] = [];
    for (const tg of kids(el, "tgroup")) {
      const line = (row: XmlElement): string => "| " + kids(row, "entry").map((e) => clean(this.blocks(e.children).join(" ")).replace(/\|/gu, "\\|")).join(" | ") + " |";
      const parts = elementKids(tg);
      const head = parts.filter((p) => p.local === "thead").flatMap((p) => kids(p, "row"));
      const body = parts.filter((p) => p.local === "tbody" || p.local === "tfoot").flatMap((p) => kids(p, "row"));
      const width = Math.max(1, ...[...head, ...body].map((r) => kids(r, "entry").length));
      rows.push(...head.map(line), "|" + " --- |".repeat(width), ...body.map(line));
    }
    const head = (label ?? "") + (title ? (label ? ": " : "") + clean(this.inline(title.children)) : "");
    return head === "" ? rows : [head, ...rows];
  }

  /** Block content as paragraphs, each a string. */
  blocks(nodes: readonly XmlNode[]): string[] {
    const out: string[] = [];
    let line = "";
    const flush = (): void => {
      const t = line.replace(/[ \t]+/gu, " ").replace(/ *\n */gu, "\n").trim();
      if (t !== "") out.push(t);
      line = "";
    };
    for (const n of nodes) {
      if (typeof n === "string") {
        line += escapeDollars(n.replace(/\s+/gu, " "));
        continue;
      }
      const block = this.block(n);
      if (block === undefined) line += this.inlineElement(n);
      else {
        flush();
        out.push(...block);
      }
    }
    flush();
    return out;
  }

  /** A block element as paragraphs; undefined for an inline element. */
  block(el: XmlElement): string[] | undefined {
    switch (el.local) {
      case "para": {
        const title = kids(el, "title")[0];
        const body = this.blocks(el.children.filter((c) => c !== title));
        return title === undefined ? body : ["**" + clean(this.inline(title.children)) + "** " + (body[0] ?? ""), ...body.slice(1)];
      }
      case "title": case "label": case "metadata":
        return [];
      case "equation": {
        const ms = el.children.filter(isElement).filter((c) => c.local === "math");
        if (ms.length === 0) return this.blocks(el.children);
        const label = this.labels.byElement.get(el)?.label;
        const lines = ms.map((m) => {
          const r = this.math(m);
          return r.text;
        }).filter((t) => t !== "");
        return label !== undefined && lines.length > 0 ? [...lines.slice(0, -1), lines[lines.length - 1] + " (" + label + ")"] : lines;
      }
      case "list": {
        const items = kids(el, "item");
        const title = kids(el, "title")[0];
        const lines = items.map((it, i) => marker(el, i) + this.blocks(it.children).join(" "));
        return title === undefined ? lines : ["**" + clean(this.inline(title.children)) + "**", ...lines];
      }
      case "item":
        return this.blocks(el.children);
      case "figure": case "subfigure":
        return this.figureBlock(el);
      case "media":
        return [this.mediaText(el).trim()];
      case "table": {
        this.cell++;
        try {
          return this.table(el);
        } finally {
          this.cell--;
        }
      }
      case "note": {
        const title = kids(el, "title")[0];
        const body = this.blocks(el.children.filter((c) => c !== title));
        return title === undefined ? body : ["**" + clean(this.inline(title.children)) + "**", ...body];
      }
      case "glossary":
        return ["**Key Terms**", ...kids(el, "definition").map((d) => {
          const term = kids(d, "term")[0];
          return "- " + clean(term ? this.inline(term.children) : "") + ": " + kids(d, "meaning").map((m) => clean(this.blocks(m.children).join(" "))).join("; ");
        })];
      case "section": case "content": case "example": case "exercise": case "problem": case "solution": case "commentary": case "definition": case "meaning":
      case "rule": case "statement": case "proof": case "div": case "preformat": case "block": case "caption":
        return this.blocks(el.children);
      case "quote":
        return el.attrs.display === "block" ? this.blocks(el.children) : undefined;
      case "code":
        return el.attrs.display === "block" ? [textOf(el)] : undefined;
      case "math": case "emphasis": case "term": case "span": case "foreign": case "cite": case "cite-title": case "sup": case "sub": case "newline": case "space":
      case "footnote": case "link": case "image":
        return undefined;
      default:
        this.count(el.local);
        return this.blocks(el.children);
    }
  }
}

/** The paragraphs of an exercise's problem, its hint and its solution. */
function exerciseParts(r: Renderer, ex: XmlElement): { statement: string; title?: string; hint?: string; answer?: string } {
  const problem = kids(ex, "problem")[0];
  const titleEl = problem ? kids(problem, "title")[0] : undefined;
  const title = titleEl ? clean(r.inline(titleEl.children)) : "";
  // Each part brings the figures its words name and do not show (Renderer.rendered).
  const statement = r.rendered(() => (problem ? r.blocks(problem.children) : r.blocks(ex.children.filter((c) => !isElement(c) || (c.local !== "solution" && c.local !== "commentary")))).join("\n"));
  const hint = r.rendered(() => kids(ex, "commentary").map((c) => r.blocks(c.children.filter((k) => !isElement(k) || k.local !== "title")).join("\n")).join("\n").trim()).trim();
  const answer = r.rendered(() => kids(ex, "solution").map((s) => r.blocks(s.children.filter((k) => !isElement(k) || k.local !== "title")).join("\n")).join("\n").trim()).trim();
  return { statement, ...(title !== "" ? { title } : {}), ...(hint !== "" ? { hint } : {}), ...(answer !== "" ? { answer } : {}) };
}

const indent = (paragraphs: string, by = "   "): string => paragraphs.split("\n").join("\n" + by);

/** Converts a whole book: Markdown, items and counts. */
export function convertBook(input: ConvertInput): ConvertedBook {
  const col = readCollection(input.collection);
  const missing: string[] = [];
  const load = (id: string): XmlElement | undefined => {
    const text = input.module(id);
    if (text === null) {
      missing.push(id);
      return undefined;
    }
    return first(parseXml(text), "document");
  };
  const titles = new Map<string, string>();
  const loadAll = (ids: readonly string[]): { id: string; doc: XmlElement }[] =>
    ids.flatMap((id) => {
      const doc = load(id);
      if (doc === undefined) return [];
      titles.set(id, clean(textOf(kids(doc, "title")[0] ?? "")));
      return [{ id, doc }];
    });
  const front = loadAll(col.front);
  const chapters: Chapter[] = col.chapters.map((c, i) => ({ number: i + 1, title: c.title, modules: loadAll(c.modules) }));
  const back = loadAll(col.back);
  const labels = numberBook(chapters, input.style);
  const r = new Renderer(labels, titles);
  const out: string[] = [...(input.preamble ?? []), ""];
  const items: SourceItem[] = [];
  const counts: Record<ItemKind, number> = { example: 0, "try-it": 0, checkpoint: 0, exercise: 0 };
  let skippedOther = 0;

  const plainModule = (heading: string, id: string, doc: XmlElement): void => {
    r.module = id;
    out.push(heading, "");
    const content = first(doc, "content");
    if (content !== undefined) for (const p of r.blocks(content.children)) out.push(p, "");
  };
  for (const m of front) plainModule("# " + (titles.get(m.id) || "Front matter"), m.id, m.doc);

  for (const ch of chapters) {
    r.chapter = ch.number;
    out.push("# Chapter " + ch.number + ". " + ch.title, "");
    const answers: string[] = [];
    let s = 0;
    for (const { id: moduleId, doc } of ch.modules) {
      r.module = moduleId;
      const intro = isIntro(doc);
      const title = titles.get(moduleId) ?? "";
      const section = intro ? undefined : ch.number + "." + ++s;
      out.push("## " + (section !== undefined ? section + " " + title : title || "Introduction"), "");
      const base = { chapter: ch.number, chapterTitle: ch.title, ...(section !== undefined ? { section, sectionTitle: title } : {}), module: moduleId };
      const addItem = (el: XmlElement, part: ItemPart, instruction: string | undefined): string[] => {
        const l = labels.byElement.get(el);
        if (l === undefined || l.kind === "figure" || l.kind === "table" || l.kind === "equation") return [];
        const kind = l.kind;
        counts[kind]++;
        let p: { statement: string; title?: string; hint?: string; answer?: string };
        if (kind === "example") {
          const ex = kids(el, "exercise")[0];
          p = ex !== undefined ? exerciseParts(r, ex) : { statement: r.rendered(() => r.blocks(el.children.filter((c) => !isElement(c) || c.local !== "title")).join("\n")) };
        } else p = exerciseParts(r, el);
        items.push({ ...base, part, kind, number: l.number, label: l.label, ...(instruction !== undefined && kind === "exercise" ? { instruction } : {}), ...p, ...(el.attrs.id !== undefined ? { id: el.attrs.id } : {}) });
        if (kind !== "example" && p.answer !== undefined) answers.push((kind === "exercise" ? l.label + "." : l.label + ".") + " " + indent(p.answer));
        if (kind === "example") {
          const exTitle = kids(el, "title")[0];
          const t = p.title ?? (exTitle !== undefined ? clean(r.inline(exTitle.children)) : "");
          const lines = ["**" + l.label + "**" + (t !== "" ? " " + t : ""), "", p.statement, ""];
          if (p.answer !== undefined) lines.push("**Solution**", "", p.answer, "");
          // Anything else in the example (a closing analysis, a note) follows.
          for (const k of elementKids(el)) if (k.local !== "exercise" && k.local !== "title") lines.push(...r.blocks([k]), "");
          return lines;
        }
        const head = (kind === "exercise" ? l.label + ". " : "**" + l.label + "** ") + (p.title !== undefined ? "**" + p.title + "** " : "");
        const lines = [head + indent(p.statement), ""];
        if (p.hint !== undefined) lines.push("   Hint: " + indent(p.hint), "");
        return lines;
      };
      const walk = (el: XmlElement, part: ItemPart, depth: number): void => {
        let instruction: string | undefined;
        for (const k of el.children) {
          if (!isElement(k)) {
            const t = clean(k);
            if (t !== "") out.push(t, "");
            continue;
          }
          if (k.local === "title" || k.local === "metadata") continue;
          if (otherEdition(k)) {
            skippedOther++;
            continue;
          }
          if (k.local === "section") {
            const c = classes(k);
            const kp = Object.entries(EXERCISE_PARTS).find(([name]) => c.has(name))?.[1] ?? part;
            const own = clean(r.inline(kids(k, "title")[0]?.children ?? []));
            let heading = own;
            if (kp === "section-exercises" && part !== kp) heading = (section ?? "") + " " + (own || (input.style === "calculus" ? "Exercises" : "Section Exercises"));
            if (kp === "review-exercises" && part !== kp) heading = "Chapter " + ch.number + " " + (own || "Review Exercises");
            if (kp === "practice-test" && part !== kp) heading = "Chapter " + ch.number + " " + (own || "Practice Test");
            const level = kp !== part && kp !== "body" ? 3 : Math.min(6, depth + 3);
            if (heading.trim() !== "") out.push("#".repeat(level) + " " + heading.trim(), "");
            walk(k, kp, kp !== part ? 1 : depth + 1);
            instruction = undefined;
            continue;
          }
          if (k.local === "example" || k.local === "exercise") {
            if (labels.byElement.has(k)) {
              out.push(...addItem(k, part, instruction));
              continue;
            }
          }
          if (isTry(k) || isCheckpoint(k)) {
            for (const e of kids(k, "exercise")) out.push(...addItem(e, part, undefined));
            continue;
          }
          let paras: string[] = [];
          // Read with the figures its words name: a group's instruction ("use the graph in Figure 4") brings them.
          const named = r.rendered(() => (paras = r.block(k) ?? [r.inline([k])]).join("\n"));
          for (const p of paras) if (p.trim() !== "") out.push(p, "");
          if (part === "body") continue;
          const refs = figureFiles(named);
          const words = clean(withoutFigureRefs(paras.join(" ")));
          if (k.local === "para" && words !== "") instruction = [words, ...refs.map((f) => figureRef(r.figures.get(f)!))].join("\n");
          // A figure printed after the group's instruction, before its exercises, belongs to the group.
          else if (instruction !== undefined && words === "" && refs.length > 0) {
            const had = new Set(figureFiles(instruction));
            const more = refs.filter((f) => !had.has(f));
            if (more.length > 0) instruction += "\n" + more.map((f) => figureRef(r.figures.get(f)!)).join("\n");
          }
        }
      };
      const content = first(doc, "content");
      if (content !== undefined) walk(content, "body", 0);
      const glossary = first(doc, "glossary");
      if (glossary !== undefined) for (const p of r.block(glossary) ?? []) out.push(p, "");
    }
    if (answers.length > 0) {
      out.push("## Chapter " + ch.number + " Answer Key", "");
      for (const a of answers) out.push(a, "");
    }
  }
  for (const m of back) plainModule("# " + (titles.get(m.id) || "Appendix"), m.id, m.doc);

  // A figure standing as a line of its own gets its number and caption under it, as the book prints them.
  const markdown = out.join("\n").replace(/\n{3,}/gu, "\n\n").trim().replace(new RegExp("^" + FIGURE_REF.source + "$", "gmu"), (line, _alt: string, file: string) => {
    const f = r.figures.get(file);
    const under = [f?.number !== undefined ? "*Figure " + f.number + ".*" : "", f?.caption ?? ""].filter((x) => x !== "").join(" ");
    return under === "" ? line : line + "\n" + under;
  }) + "\n";
  // A group's instruction ends where an exercise brings its own setup (groups.ts): the source does not mark it.
  const ended = endGroups(items).map((it) => {
    const files = [...new Set([it.instruction ?? "", it.statement, it.hint ?? "", it.answer ?? ""].flatMap(figureFiles))];
    const figures = files.flatMap((f) => (r.figures.has(f) ? [r.figures.get(f)!] : []));
    return figures.length > 0 ? { ...it, figures } : it;
  });
  return {
    title: col.title, licence: col.licence, markdown, items: ended,
    stats: {
      chapters: chapters.length, modules: front.length + back.length + chapters.reduce((n, c) => n + c.modules.length, 0), items: counts, maths: r.maths, tally: r.tally, unhandled: r.unhandled, missing, otherEdition: skippedOther,
      figures: { files: r.figures.size, items: ended.filter((it) => it.figures !== undefined).length, words: r.words },
    },
  };
}
