import { tempDir, removeTempDirs } from "./test-tmp.ts";
import { afterAll, expect, test } from "bun:test";
import { rm } from "node:fs/promises";

import { join } from "node:path";
import { APPLET_ICON_PATH, startServer } from "./index.ts";

afterAll(removeTempDirs);

const FIVE = ["v", "name", "version", "entry", "files"];

async function withServer(appletIcon: boolean | undefined, body: (base: string) => Promise<void>): Promise<void> {
  const dataDir = await tempDir("lara-brand-server-");
  const server = await startServer({ port: 0, tailscale: false, allowHosts: [], dev: false, dataDir, log: () => undefined, env: () => undefined, ...(appletIcon === undefined ? {} : { appletIcon }) });
  try {
    await body("http://127.0.0.1:" + server.port);
  } finally {
    server.stop();
    await rm(dataDir, { recursive: true, force: true });
  }
}

test("the brand files are served with their types, the page's security headers, and the Host rule", async () => {
  await withServer(undefined, async (base) => {
    const cases: [string, string][] = [
      ["/brand/icon.svg", "image/svg+xml"],
      ["/brand/icon-square.svg", "image/svg+xml"],
      ["/brand/wordmark.svg", "image/svg+xml"],
      ["/brand/favicon-32.png", "image/png"],
      ["/brand/apple-touch-icon.png", "image/png"],
      ["/brand/icon-192.png", "image/png"],
      ["/brand/icon-512.png", "image/png"],
      ["/brand/icon-maskable-512.png", "image/png"],
      ["/brand/icon-square-512.png", "image/png"],
      ["/brand/icon-applet-512.png", "image/png"],
      ["/brand/icon-small.svg", "image/svg+xml"],
      ["/brand/icon-small-square.svg", "image/svg+xml"],
      ["/brand/lara.webmanifest", "application/manifest+json"],
    ];
    for (const [path, type] of cases) {
      const r = await fetch(base + path);
      expect({ path, status: r.status, type: r.headers.get("content-type"), nosniff: r.headers.get("x-content-type-options") }).toEqual({ path, status: 200, type, nosniff: "nosniff" });
      const csp = r.headers.get("content-security-policy") ?? "";
      // The manifest falls under default-src (no manifest-src of its own) and the icons under img-src: both this origin.
      expect({ path, self: csp.includes("default-src 'self'"), img: /img-src 'self'/.test(csp), manifest: !/manifest-src/.test(csp) || /manifest-src 'self'/.test(csp) }).toEqual({ path, self: true, img: true, manifest: true });
      await r.arrayBuffer();
    }
    const manifest = (await (await fetch(base + "/brand/lara.webmanifest")).json()) as { name: string; icons: { src: string }[] };
    expect(manifest.name).toBe("Lära");
    for (const icon of manifest.icons) expect({ src: icon.src, status: (await fetch(base + icon.src)).status }).toEqual({ src: icon.src, status: 200 });
    // A page on another site cannot read them by renaming itself.
    expect((await fetch(base + "/brand/icon.svg", { headers: { host: "evil.example" } })).status).not.toBe(200);
  });
});

test("off by default, the applet manifest has exactly its five keys and still lists the icon file", async () => {
  await withServer(undefined, async (base) => {
    const m = (await (await fetch(base + "/applet/manifest.json")).json()) as { files: { path: string; type: string; size: number }[] };
    expect(Object.keys(m)).toEqual(FIVE);
    const icon = m.files.find((f) => f.path === APPLET_ICON_PATH);
    expect(icon?.type).toBe("image/png");
    expect(icon!.size).toBeLessThanOrEqual(256 * 1024);
    expect((await fetch(base + "/applet/files/" + APPLET_ICON_PATH)).headers.get("content-type")).toBe("image/png");
  });
});

test("with --applet-icon on, the applet manifest also names its icon", async () => {
  await withServer(true, async (base) => {
    const m = (await (await fetch(base + "/applet/manifest.json")).json()) as Record<string, unknown>;
    expect(Object.keys(m)).toEqual([...FIVE, "icon"]);
    expect(m.icon).toBe(APPLET_ICON_PATH);
  });
});
