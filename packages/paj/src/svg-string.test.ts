import { expect, test } from "bun:test";
import { createPen } from "./pen.ts";
import { paper } from "./palette.ts";
import { arcPathData } from "./svg-node.ts";
import { escapeXml, shapesToSvg, svgDocument } from "./svg-string.ts";
import { mapper } from "./vec.ts";

const pen = () => createPen({ map: mapper({ origin: [0, 100], scale: 10 }), palette: paper });

test("escapeXml covers the five special characters", () => {
  expect(escapeXml(`<a href="x">&'</a>`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;");
});

test("text and attribute values are escaped, so text can never become markup", () => {
  const p = pen();
  p.text([0, 0], "<script>alert(1)</script> & co", { color: '"/><script>' });
  const svg = shapesToSvg(p.shapes());
  expect(svg).not.toContain("<script>");
  expect(svg).toContain("&lt;script&gt;alert(1)&lt;/script&gt; &amp; co");
  expect(svg).toContain('fill="&quot;/&gt;&lt;script&gt;"');
});

test("a line drawn to half its length", () => {
  const p = pen();
  p.line([0, 0], [10, 0], { color: "#123456", width: 2, fraction: 0.5, opacity: 0.5, dashed: true });
  expect(shapesToSvg(p.shapes())).toBe(
    '<line x1="0.0" y1="100.0" x2="50.0" y2="100.0" stroke="#123456" stroke-width="2" opacity="0.500" stroke-linecap="round" stroke-dasharray="8 8"/>',
  );
});

test("every record kind renders to its element", () => {
  const p = pen();
  p.line([0, 0], [1, 1]);
  p.polygon([[0, 0], [1, 0], [0, 1]], { fill: "#abc", fillOpacity: 0.3 });
  p.dot([0, 0]);
  p.text([0, 0], "t");
  p.arc([0, 0], [1, 0], [0, 1]);
  p.rightAngle([0, 0], [1, 0], [0, 1]);
  p.path([[0, 0], [1, 0], [1, 1]], { closed: true });
  const tags = [...shapesToSvg(p.shapes()).matchAll(/<(\w+)/g)].map((m) => m[1]);
  expect(tags).toEqual(["line", "polygon", "circle", "text", "path", "polyline", "path"]);
  expect(shapesToSvg(p.shapes())).toContain('d="M0.0 100.0 L10.0 100.0 L10.0 90.0 Z"');
});

test("arcs longer than half a turn stay valid", () => {
  const full = arcPathData({ center: [0, 0], radius: 10, start: 0, sweep: 2 * Math.PI, fraction: 1 });
  expect(full.match(/A/g)?.length).toBe(2);
  const quarter = arcPathData({ center: [0, 0], radius: 10, start: 0, sweep: Math.PI / 2, fraction: 1 });
  expect(quarter).toBe("M10.0 0.0 A10.0 10.0 0 0 1 0.0 10.0");
});

test("a document has a viewBox, a background, a title and a description", () => {
  const doc = svgDocument([], { width: 900, height: 520, background: "#faf9f6", title: "A & B", description: "d" });
  expect(doc).toBe(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 520" role="img" aria-label="A &amp; B"><title>A &amp; B</title><desc>d</desc><rect width="900" height="520" fill="#faf9f6"/></svg>',
  );
});
