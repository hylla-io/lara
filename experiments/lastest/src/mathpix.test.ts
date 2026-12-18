import { describe, expect, test } from "bun:test";
import { mathpix, MathpixError, type MathpixFetch, textToBlocks } from "./mathpix.ts";

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function fakeFetch(status: number, reply: unknown): { fetch: MathpixFetch; sent: Sent[] } {
  const sent: Sent[] = [];
  return {
    sent,
    fetch: async (url, init) => {
      sent.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
      return { status, text: async () => (typeof reply === "string" ? reply : JSON.stringify(reply)) };
    },
  };
}

const image = { mediaType: "image/png", data: new Uint8Array([1, 2, 3]) };
const env = { appId: () => "id-from-env", appKey: () => "key-from-env" };

describe("mathpix", () => {
  test("sends the image, the keys as headers and asks them not to keep it", async () => {
    const f = fakeFetch(200, { request_id: "r", text: "Solve\n\\[\nx^2=4\n\\]", confidence: 0.9 });
    const read = mathpix({ fetch: f.fetch, ...env });
    const out = await read({ image });
    const s = f.sent[0]!;
    expect(s.url).toBe("https://api.mathpix.com/v3/text");
    expect(s.headers.app_id).toBe("id-from-env");
    expect(s.headers.app_key).toBe("key-from-env");
    expect(s.body.src).toBe("data:image/png;base64,AQID");
    expect(s.body.metadata).toEqual({ improve_mathpix: false });
    expect(s.body.formats).toEqual(["text"]);
    expect(Object.keys(s.body).sort()).toEqual(["formats", "math_display_delimiters", "math_inline_delimiters", "metadata", "rm_spaces", "src"]);
    expect(out.blocks.map((b) => [b.kind, b.text ?? b.latex])).toEqual([
      ["text", "Solve"],
      ["math", "x^2=4"],
    ]);
    expect(out.blocks[0]!.doubt).toBeCloseTo(0.1);
    expect(out.usage.costUsd).toBe(0.002);
  });

  test("reads the keys at call time and refuses without them, before sending", async () => {
    let key: string | undefined;
    const f = fakeFetch(200, { text: "a" });
    const read = mathpix({ fetch: f.fetch, appId: () => "id", appKey: () => key });
    await expect(read({ image })).rejects.toMatchObject({ kind: "no-credentials" });
    expect(f.sent).toHaveLength(0);
    key = "k";
    await read({ image });
    expect(f.sent).toHaveLength(1);
  });

  test("a refusal or an HTTP error never quotes the reply or the key", async () => {
    const refused = mathpix({ fetch: fakeFetch(200, { error: "secret reply text", error_info: { id: "image_no_content" } }).fetch, ...env });
    const e1 = await refused({ image }).catch((e: unknown) => e);
    expect(e1).toBeInstanceOf(MathpixError);
    expect(String(e1)).toContain("image_no_content");
    expect(String(e1)).not.toContain("secret");
    const http = mathpix({ fetch: fakeFetch(401, "secret body key-from-env").fetch, ...env });
    const e2 = await http({ image }).catch((e: unknown) => e);
    expect(e2).toMatchObject({ kind: "http", status: 401 });
    expect(String(e2)).not.toContain("secret");
    expect(String(e2)).not.toContain("key-from-env");
  });

  test("refuses an image over their 2 MB limit without sending", async () => {
    const f = fakeFetch(200, { text: "a" });
    const big = { mediaType: "image/png", data: new Uint8Array(1_600_000) };
    await expect(mathpix({ fetch: f.fetch, ...env })({ image: big })).rejects.toMatchObject({ kind: "too-large" });
    expect(f.sent).toHaveLength(0);
  });
});

describe("textToBlocks", () => {
  test("splits text lines, lone formulas and display math", () => {
    const blocks = textToBlocks("Let $x$ be real\n$y=2$\n$$a+b$$\n\\[ \\frac{1}{2} \\]\n\n", 0);
    expect(blocks.map((b) => [b.kind, b.text ?? b.latex])).toEqual([
      ["text", "Let $x$ be real"],
      ["math", "y=2"],
      ["math", "a+b"],
      ["math", "\\frac{1}{2}"],
    ]);
  });
});
