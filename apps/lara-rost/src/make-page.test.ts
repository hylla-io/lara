import { expect, test } from "bun:test";
import { SILENT_WAV_BYTES } from "@hylla-io/paj";
import { buildMakeScript, createMakePage, MAKE_CSP, renderMakePage } from "./make-page.ts";
import { accessCheck } from "./narration-api.ts";

const HOST = "127.0.0.1:4557";
const get = (path: string, host = HOST) => new Request(`http://${host}${path}`, { headers: { host } });
const page = createMakePage({ check: accessCheck({ host: "127.0.0.1", port: 4557 }), script: "/* script */" });

test("the page names the keys line, the steps, and loads nothing from elsewhere", async () => {
  const html = renderMakePage();
  for (const want of ['id="keys"', "OPENROUTER_API_KEY", "start this program in a shell where", "Where the text goes", "Cost for this scene", "Make narration (choose a voice first)", 'role="status"', '<html lang="en">']) {
    expect([want, html.includes(want)]).toEqual([want, true]);
  }
  expect(html).not.toMatch(/(src|href)="https?:/);
  const r = page(get("/make"));
  expect(r?.headers.get("content-security-policy")).toBe(MAKE_CSP);
  expect(MAKE_CSP).toContain("connect-src 'self'");
  expect(MAKE_CSP).toContain("media-src 'self'");
  expect(page(get("/make", "evil.example:4557"))?.status).toBe(421);
  expect(page(get("/"))).toBe(null);
  expect(page(get("/api/voices"))).toBe(null);
  const wav = page(get("/make/silence.wav"));
  expect(Array.from(new Uint8Array(await (wav as Response).arrayBuffer()))).toEqual(Array.from(SILENT_WAV_BYTES));
  expect((page(get("/make/app.js")) as Response).headers.get("content-type")).toContain("javascript");
});

test("the page's script bundles from files on this Mac, with paj's player in it", async () => {
  const script = await buildMakeScript();
  expect(script.length).toBeGreaterThan(1000);
  expect(script).toContain("/api/narration/make");
  expect(script).toContain("/make/silence.wav");
});
