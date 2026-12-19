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
  expect(kinds("index.html", '<script>fetch("ftp://h/x")</script>')).toEqual(["absolute-url ftp://h/x"]);
});

test("a load computed at run time is counted as unchecked, not passed", () => {
  const r = scanFile("assets/ink-page.js", "fetch(url);fetch(`${base}/x`)", has);
  expect(r.refs).toEqual([]);
  expect(r.unchecked.length).toBe(2);
});

test("files that are not HTML, CSS or JS are not read", () => {
  expect(kinds("silence.wav", "https://example.com")).toEqual([]);
});

test("escaped slashes, a meta refresh, XMLHttpRequest, window.fetch and other schemes are caught", () => {
  const js = 'const a = "https:\\/\\/evil.example\\/x";\nconst b = "\\/\\/evil.example.com\\/y";\nconst x = new XMLHttpRequest(); x.open("GET", "/sync/push");\nwindow.fetch("/other");\nnew WebSocket("ws://h.example/s")';
  expect(kinds("assets/ink-page.js", js)).toEqual([
    "absolute-url https://evil.example/x",
    "absolute-url ws://h.example/s",
    "protocol-relative //evil.example.com/y",
    "load-outside /other",
    "load-outside /sync/push",
  ]);
  expect(kinds("index.html", '<meta http-equiv="refresh" content="0; url=//evil.example.com/">')).toEqual(["protocol-relative //evil.example.com/"]);
  expect(kinds("index.html", "<meta http-equiv=refresh content='5;URL=/gone.html'>")).toEqual(["load-outside /gone.html"]);
  expect(kinds("index.html", '<script src="data:text/javascript,fetch(1)"></script>')).toEqual(["script-data data:text/javascript,fetch(1)"]);
  expect(kinds("assets/ink-page.js", 'import("data:text/javascript,1");x.open("POST", "/api/ok")')).toEqual(["script-data data:text/javascript,1"]);
  expect(kinds("canvas.css", "a{background:url(ftp://files.example/a.png)}")).toEqual(["absolute-url ftp://files.example/a.png"]);
});

test("a bracket reach to fetch and an address joined at run time are unchecked", () => {
  const r = scanFile("assets/ink-page.js", 'window["fetch"](u);\nconst h = "/" + "/evil.example";\nconst g = "https:" + "//" + host;\nconst k = "//" + host;\nself[\'XMLHttpRequest\']', has);
  expect(r.refs).toEqual([]);
  expect([...new Set(r.unchecked.map((u) => u.line))]).toEqual([1, 2, 3, 4, 5]);
  expect(scanFile("assets/ink-page.js", 'const s = "a" + "b"; fetch("/api/x" + q)', has).unchecked).toEqual([]);
  // Store keys made with a colon are not addresses; a network scheme joined at run time still is.
  const keys = scanFile("assets/ink-page.js", 'const v = "view:" + id;\nconst c = "lara-unsent:" + p;\nconst w = "WSS:" + host;\nconst f = \'file:/\' + p;', has);
  expect(keys.unchecked.map((u) => u.line)).toEqual([3, 4]);
});
