/**
 * Text loaders for the shapes the course's sources come in: Markdown, plain text (Project
 * Gutenberg files among them), HTML books and LaTeX sources. Each returns Markdown-like text
 * the splitter reads: "#" starts a chapter, "##" a section, page markers give pages. PDF needs
 * an outside text extractor; only its interface is here.
 */

export const TEXT_FORMATS = ["markdown", "text", "html", "latex", "pdf"] as const;
export type TextFormat = (typeof TEXT_FORMATS)[number];

/** The format a file name suggests; undefined when the extension is not one of ours. */
export function formatOf(path: string): TextFormat | undefined {
  const ext = /\.([a-z]+)$/iu.exec(path)?.[1]?.toLowerCase();
  if (ext === "md" || ext === "markdown") return "markdown";
  if (ext === "txt") return "text";
  if (ext === "html" || ext === "htm" || ext === "xhtml") return "html";
  if (ext === "tex") return "latex";
  if (ext === "pdf") return "pdf";
  return undefined;
}

const BOM = String.fromCodePoint(0xfeff);

function normalise(text: string): string {
  return (text.startsWith(BOM) ? text.slice(1) : text).replace(/\r\n?/gu, "\n");
}

/** Markdown as it is, with line ends and a byte-order mark tidied. */
export function loadMarkdown(text: string): string {
  return normalise(text);
}

const GUTENBERG_START = /^\*{3}\s*START OF (?:THE|THIS) PROJECT GUTENBERG E(?:BOOK|TEXT)[^\n]*$/imu;
const GUTENBERG_END = /^\*{3}\s*END OF (?:THE|THIS) PROJECT GUTENBERG E(?:BOOK|TEXT)[^\n]*$/imu;

/**
 * The body of a Project Gutenberg file: what lies between its START and END lines, so the
 * licence header and footer are not read as the book. Text without the lines is returned whole.
 */
export function stripGutenberg(text: string): string {
  const t = normalise(text);
  const start = GUTENBERG_START.exec(t);
  const from = start ? start.index + start[0].length : 0;
  const rest = t.slice(from);
  const end = GUTENBERG_END.exec(rest);
  return (end ? rest.slice(0, end.index) : rest).replace(/^\n+/u, "");
}

/** Plain text: a Gutenberg file loses its header and footer; headings are found by the splitter's plain-text rules. */
export function loadPlainText(text: string): string {
  return stripGutenberg(text);
}

const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", pi: "π", minus: "−", times: "×",
};

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/giu, (whole, name: string) => {
    if (/^#x/iu.test(name)) return safeChar(Number.parseInt(name.slice(2), 16), whole);
    if (name.startsWith("#")) return safeChar(Number.parseInt(name.slice(1), 10), whole);
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

function safeChar(code: number, fallback: string): string {
  return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : fallback;
}

/**
 * An HTML book as Markdown-like text: h1 starts a chapter, h2 a section, deeper headings stay
 * inside; paragraphs, line breaks and list items become lines; scripts, styles and the head are
 * dropped; every other tag is removed and entities are decoded. Text only: nothing is run.
 */
export function htmlToText(html: string): string {
  let t = normalise(html)
    .replace(/<!--[\s\S]*?-->/gu, "")
    .replace(/<(script|style|head|nav)\b[\s\S]*?<\/\1\s*>/giu, "");
  t = t.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1\s*>/giu, (_m, level: string, inner: string) => {
    const title = decodeEntities(inner.replace(/<[^>]*>/gu, "")).replace(/\s+/gu, " ").trim();
    return `\n\n${"#".repeat(Math.min(Number(level), 3))} ${title}\n\n`;
  });
  t = t
    .replace(/<li\b[^>]*>/giu, "\n- ")
    .replace(/<br\s*\/?>/giu, "\n")
    .replace(/<\/(p|div|li|tr|blockquote|pre|section|article)\s*>/giu, "\n\n")
    .replace(/<[^>]*>/gu, "");
  t = decodeEntities(t)
    .split("\n")
    .map((l) => l.replace(/[ \t]+/gu, " ").trim())
    .join("\n");
  return `${t.replace(/\n{3,}/gu, "\n\n").trim()}\n`;
}

/**
 * A LaTeX source as Markdown-like text: \chapter starts a chapter, \section a section,
 * \subsection a deeper heading; the preamble, comments, labels and index entries go; the
 * mathematics stays as written. Not a TeX engine: macros are not expanded.
 */
export function latexToText(tex: string): string {
  let t = normalise(tex);
  const begin = t.indexOf("\\begin{document}");
  if (begin >= 0) t = t.slice(begin + "\\begin{document}".length);
  const end = t.indexOf("\\end{document}");
  if (end >= 0) t = t.slice(0, end);
  t = t
    .split("\n")
    .map((l) => l.replace(/(^|[^\\])%.*$/u, "$1"))
    .join("\n")
    .replace(/\\(?:label|index)\{[^}]*\}/gu, "");
  const heading = (cmd: string, marks: string): void => {
    t = t.replace(new RegExp("\\\\" + cmd + "\\*?(?:\\[[^\\]]*\\])?\\{([^}]*)\\}", "gu"), (_m, title: string) => `\n\n${marks} ${title.trim()}\n\n`);
  };
  heading("chapter", "#");
  heading("section", "##");
  heading("subsection", "###");
  return `${t.replace(/\n{3,}/gu, "\n\n").trim()}\n`;
}

/**
 * The seam for PDF text. No extractor is a dependency: one would be Mozilla's pdf.js
 * (pdfjs-dist, Apache-2.0) run in-process, or poppler's pdftotext (GPL) run as an outside
 * program with one page per form feed. Either goes behind this interface.
 */
export interface PdfTextExtractor {
  readonly name: string;
  /** The text of each page, in order. */
  pages(bytes: Uint8Array): Promise<readonly string[]>;
}

/** Pages as one text with a page marker before each, so every window knows its pages. */
export function pagesToText(pages: readonly string[], firstPage = 1): string {
  return pages.map((p, i) => `<!-- page ${firstPage + i} -->\n\n${normalise(p).trim()}\n`).join("\n");
}

export interface LoadDeps {
  readText(path: string): Promise<string>;
  readBytes?(path: string): Promise<Uint8Array>;
  pdf?: PdfTextExtractor;
}

/** Reads a source file and turns it into splitter text by its format (from the name unless given). */
export async function loadText(path: string, deps: LoadDeps, format?: TextFormat): Promise<string> {
  const f = format ?? formatOf(path);
  if (f === undefined) throw new Error(`lara-bok: cannot tell the format of ${path}; give one of ${TEXT_FORMATS.join(", ")}`);
  if (f === "pdf") {
    if (deps.pdf === undefined || deps.readBytes === undefined)
      throw new Error(`lara-bok: ${path} is a PDF, and no PDF text extractor is set up; extract its text first (one page marker per page) or give a PdfTextExtractor`);
    return pagesToText(await deps.pdf.pages(await deps.readBytes(path)));
  }
  const raw = await deps.readText(path);
  if (f === "markdown") return loadMarkdown(raw);
  if (f === "text") return loadPlainText(raw);
  if (f === "html") return htmlToText(raw);
  return latexToText(raw);
}
