import { expect, test } from "bun:test";
import { stat } from "node:fs/promises";
import { dirname } from "node:path";
import { tempPrivateFiles } from "./private-file.ts";

test("tempPrivateFiles writes a 0600 file in a 0700 directory and removes both", async () => {
  const f = await tempPrivateFiles.write("the system prompt");
  try {
    expect(await Bun.file(f.path).text()).toBe("the system prompt");
    expect((await stat(f.path)).mode & 0o777).toBe(0o600);
    expect((await stat(dirname(f.path))).mode & 0o777).toBe(0o700);
  } finally {
    await f.remove();
  }
  expect(await Bun.file(f.path).exists()).toBe(false);
  expect(await stat(dirname(f.path)).catch(() => "gone")).toBe("gone");
});
