import { expect, test } from "bun:test";
import * as entry from "lara-server";

test("the entry loads by package name without starting a server", () => {
  expect(typeof entry.startServer).toBe("function");
  expect(typeof entry.hostAllowed).toBe("function");
  expect(entry.DEFAULT_PORT).toBe(8790);
});
