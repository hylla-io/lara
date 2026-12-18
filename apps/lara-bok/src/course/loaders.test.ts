import { describe, expect, test } from "bun:test";
import { segments } from "../split.ts";
import { formatOf, htmlToText, latexToText, loadText, pagesToText, type PdfTextExtractor, stripGutenberg } from "./loaders.ts";

const titles = (text: string) => segments(text).map((s) => [s.chapter ?? null, s.section ?? null]);

describe("loaders", () => {
  test("the format comes from the name", () => {
    expect(["a.md", "b.TXT", "c.htm", "d.tex", "e.pdf", "f.epub"].map(formatOf)).toEqual(["markdown", "text", "html", "latex", "pdf", undefined]);
  });

  test("a Gutenberg file keeps only its body", () => {
    const file = [
      "The Project Gutenberg eBook of Made Up", "licence words", "*** START OF THE PROJECT GUTENBERG EBOOK MADE UP ***", "",
      "Chapter 1 Coins", "", "Body.", "*** END OF THE PROJECT GUTENBERG EBOOK MADE UP ***", "more licence",
    ].join("\r\n");
    expect(stripGutenberg(file)).toBe("Chapter 1 Coins\n\nBody.\n");
  });

  test("HTML headings become chapters and sections; tags, scripts and entities are handled", () => {
    const html = "<html><head><title>x</title></head><body><script>alert(1)</script><h1>Chapter 1. Angles</h1>"
      + "<h2>1.1 Radians</h2><p>An arc &amp; a radius: s/r &lt; 7&#8212;so.</p><ul><li>one</li></ul></body></html>";
    const text = htmlToText(html);
    expect(text).not.toContain("alert");
    expect(text).toContain("An arc & a radius: s/r < 7—so.");
    expect(text).toContain("- one");
    expect(titles(text)).toEqual([["Chapter 1. Angles", "1.1 Radians"]]);
  });

  test("LaTeX chapters and sections become headings; preamble and comments go, mathematics stays", () => {
    const tex = "\\documentclass{book}\n\\begin{document}\n\\chapter{Equations}\\label{c1}\n\\section[short]{First order}\n"
      + "We solve $y' = ky$. % a private note\n100\\% sure.\n\\end{document}";
    const text = latexToText(tex);
    expect(text).toContain("$y' = ky$.");
    expect(text).not.toContain("private note");
    expect(text).toContain("100\\% sure.");
    expect(titles(text)).toEqual([["Equations", "First order"]]);
  });

  test("a PDF needs an extractor; pages get page markers", async () => {
    const deps = { readText: async () => "", readBytes: async () => new Uint8Array([1]) };
    await expect(loadText("book.pdf", deps)).rejects.toThrow("no PDF text extractor");
    const pdf: PdfTextExtractor = { name: "fake", pages: async () => ["# Chapter 1. A\n\n## 1.1 B\n\nText.", "More."] };
    const text = await loadText("book.pdf", { ...deps, pdf });
    expect(text).toBe(pagesToText(["# Chapter 1. A\n\n## 1.1 B\n\nText.", "More."]));
    expect(text).toContain("<!-- page 2 -->");
  });
});
