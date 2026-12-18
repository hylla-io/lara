import { expect, test } from "bun:test";
import { scanFile } from "./scan.ts";

const bundle = new Set(["index.html", "canvas.css", "assets/ink-page.js", "map.html", "silence.wav", "sub/index.html"]);
const has = (p: string): boolean => bundle.has(p);
const kinds = (path: string, text: string): string[] => scanFile(path, text, has).refs.map((r) => r.kind + " " + r.text);

test("what stays inside the bundle or under /api/ passes", () => {
  const html = [
    '<link rel="stylesheet" href="/canvas.css">',
    '<script type="module" src="/assets/ink-page.js"></script>',
    '<a href="/map.html">Map</a> <a href="#top">Top</a> <a href="/">Home</a> <a href="sub/">Sub</a>',
    '<button data-tool="pen">Pen</button>',
    '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
    '<form action="/api/search"></form>',
  ].join("\n");
  expect(kinds("index.html", html)).toEqual([]);
  expect(kinds("canvas.css", "a{background:url(data:image/png;base64,AA)} b{background:url('/silence.wav')}")).toEqual([]);
  const js = 'fetch("/api/pages");fetch(`/api/canvas/${id}`);new Audio("/silence.wav");import("./ink-page.js");document.createElementNS("http://www.w3.org/1998/Math/MathML","math")';
  expect(kinds("assets/ink-page.js", js)).toEqual([]);
});

test("addresses and loads that reach past the bundle are each reported with their line", () => {
  const html = '<p>x</p>\n<script src="https://cdn.example.com/a.js"></script>\n<img src="//cdn.example.com/b.png">\n<link href="/missing.css">';
  const refs = scanFile("index.html", html, has).refs;
  expect(refs.map((r) => [r.line, r.kind])).toEqual([
    [2, "absolute-url"],
    [3, "protocol-relative"],
    [4, "load-outside"],
  ]);
  expect(kinds("canvas.css", '@import "//fonts.example.com/f.css"; a{background:url(http://x.example/y.png)} b{src:url(../../up.woff2)}')).toEqual([
    "absolute-url http://x.example/y.png",
    "load-outside ../../up.woff2",
    "protocol-relative //fonts.example.com/f.css",
  ]);
  expect(kinds("assets/ink-page.js", 'fetch("/sync/push");fetch(`/other/${x}`);import("./nope.js");new WebSocket("wss://h.example/s");const u="//evil.example.com/x"')).toEqual([
    "absolute-url wss://h.example/s",
    "protocol-relative //evil.example.com/x",
    "load-outside /sync/push",
    "load-outside /other/${...}",
    "load-outside ./nope.js",
  ]);
  expect(kinds("index.html", '<script>fetch("ftp://h/x")</script>')).toEqual(["load-outside ftp://h/x"]);
});

test("a load computed at run time is counted as unchecked, not passed", () => {
  const r = scanFile("assets/ink-page.js", "fetch(url);fetch(`${base}/x`)", has);
  expect(r.refs).toEqual([]);
  expect(r.unchecked.length).toBe(2);
});

test("files that are not HTML, CSS or JS are not read", () => {
  expect(kinds("silence.wav", "https://example.com")).toEqual([]);
});
