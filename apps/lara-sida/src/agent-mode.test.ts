import { expect, test } from "bun:test";
import { defaultAgentMode, MODE_WORDS } from "./agent-mode.ts";

test("the menu's Agent opens on Do with a selection, else on Explain", () => {
  expect(defaultAgentMode(true)).toBe("do");
  expect(defaultAgentMode(false)).toBe("explain");
  expect(MODE_WORDS).toEqual({ do: "Do", explain: "Explain" });
});
