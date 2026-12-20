import { expect, test } from "bun:test";
import { SILENT_WAV_BYTES } from "@hylla-io/paj";
import { buildMakeScript, createMakePage, MAKE_CSP, renderMakePage } from "./make-page.ts";
import { accessCheck } from "./narration-api.ts";

const HOST = "127.0.0.1:4557";
const get = (path: string, host = HOST) => new Request(`http://${host}${path}`, { headers: { host } });
const page = createMakePage({ check: accessCheck({ host: "127.0.0.1", port: 4557 }), script: "/* script */" });

test("the page names the keys line, the steps, and loads nothing from elsewhere", async () => {
  const html = renderMakePage();
  for (const want of ['id="keys"', 'id="show"', 'id="plan-sum"', 'id="pin"', "Choose a voice below", '<details class="h-details others" id="others"><summary>Other voices</summary>', 'role="status"', '<html lang="en">']) {
    expect([want, html.includes(want)]).toEqual([want, true]);
  }
  // One filled primary button: Make. Show voices is gone (a scene is priced when chosen); pasted text has a plain button.
  expect(html.match(/h-btn--primary/g)?.length).toBe(1);
  expect(html).toContain('<button type="button" class="h-btn" id="show">Price these sentences</button>');
  // No variable name or price figure in the page itself.
  expect(html).not.toMatch(/_API_KEY|\$0\./);
  // No table: one compact row per voice, made by the script. One short sentence under the title.
  expect(html).not.toContain("<table");
  expect(/<p class="h-lede">([^<]*)<\/p>/.exec(html)?.[1]?.split(". ").length).toBe(1);
  // The page's own styles are files from this server.
  expect(html).not.toMatch(/<style|style="/);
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
  // The unlock clip is the same-origin /silence.wav, served with byte ranges (iOS needs them to play it).
  expect(script).toContain('"/silence.wav"');
});
