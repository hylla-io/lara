import { describe, expect, test } from "bun:test";
import { all, classes, decodeEntities, first, isElement, kids, parseXml, textOf } from "./xml.ts";

describe("parseXml: a tolerant reader", () => {
  test("elements, attributes, text, entities, comments and CDATA", () => {
    const doc = parseXml('<?xml version="1.0"?><!-- note --><a x="1" y=\'t &amp; u\'><b>one &lt; two</b><![CDATA[<raw>]]><c/></a>');
    const a = first(doc, "a")!;
    expect(a.attrs).toEqual({ x: "1", y: "t & u" });
    expect(textOf(kids(a, "b")[0]!)).toBe("one < two");
    expect(a.children.some((c) => c === "<raw>")).toBe(true);
    expect(kids(a, "c")).toHaveLength(1);
  });
  test("a prefixed name keeps its prefix and gives its local name", () => {
    const el = first(parseXml('<m:math xmlns:m="x"><m:mi>x</m:mi></m:math>'), "math")!;
    expect(el.name).toBe("m:math");
    expect(all(el, "mi").map(textOf)).toEqual(["x"]);
  });
  test("a > inside a quoted attribute does not end the tag", () => {
    const el = first(parseXml('<a t="1 > 0">z</a>'), "a")!;
    expect(el.attrs.t).toBe("1 > 0");
    expect(textOf(el)).toBe("z");
  });
  test("a stray closing tag is skipped and an open element is closed at the end", () => {
    const doc = parseXml("<a><b>x</c></b><d>y");
    const a = first(doc, "a")!;
    expect(textOf(a)).toBe("xy");
    expect(isElement(kids(a, "d")[0])).toBe(true);
  });
  test("numeric entities decode; an unknown named entity stays and is counted", () => {
    const unknown = new Map<string, number>();
    expect(decodeEntities("&#x3c0;&#960;&foo;", unknown)).toBe("ππ&foo;");
    expect([...unknown]).toEqual([["&foo;", 1]]);
  });
  test("classes reads the class attribute as words", () => {
    expect([...classes(first(parseXml('<n class="precalculus  try"/>'), "n")!)]).toEqual(["precalculus", "try"]);
  });
});
