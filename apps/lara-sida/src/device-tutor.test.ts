import { expect, test } from "bun:test";
import { newTutorState } from "lara-larare/core";
import { capReachedWords, connectionWords, deviceTutorFooter, fitState, macOffAdvice, OFFLINE_TUTOR_LEDE, unavailableLines, whereOf } from "./device-tutor.ts";

test("what the tutor is told it cannot see, with the place's name when the page knows it", () => {
  const free = unavailableLines(null);
  expect(free.join(" ")).toContain("the course map");
  expect(free.join(" ")).toContain("notes about him");
  expect(unavailableLines({ kind: "concept", id: "c/slope", title: "Slope" }).at(-1)).toBe('He asked at the concept "Slope" (id c/slope) of his course; its text is on the Mac and not here.');
  expect(unavailableLines({ kind: "problem", id: "p1", title: null }).at(-1)).toBe("He asked at the problem id p1 of his course; its text is on the Mac and not here.");
});

test("the Mac-off page in plain words: one line, the model's name, the service, one limit", () => {
  expect(OFFLINE_TUTOR_LEDE).toBe("The Mac is off. Answers can't use your notes.");
  const footer = deviceTutorFooter({ model: "qwen/qwen3.8-27b", connection: "openrouter", host: "openrouter.ai", capTokens: 150_000 });
  expect(footer).toBe("Qwen 3.8 27B answers on this device, through OpenRouter. Up to 150,000 tokens a day.");
  // Never a raw id, never a lowercase service slug.
  expect(footer).not.toMatch(/[a-z0-9]\/[a-z0-9]|openrouter/);
  // A connection to a service Lära does not know by name keeps the name it was given.
  expect(connectionWords("Work", "llm.example.com:8443")).toBe("Work");
  expect(connectionWords("x", "api.openai.com")).toBe("OpenAI");
  expect(macOffAdvice("no-connections")).toBe("The Mac is off. To ask from this device, add a connection in ro's Settings\u00a0›\u00a0Applets.");
  expect(macOffAdvice("not-chosen")).toBe("The Mac is off. To ask from this device, choose a connection in Settings.");
  expect(capReachedWords("This connection has made its requests for today; the cap resets at midnight, this device's time.")).toBe("Today's limit is reached. Ask again after midnight.");
  expect(capReachedWords("This connection has used its tokens for today; the cap resets at midnight, this device's time.")).toBe("Today's limit is reached. Ask again after midnight.");
  expect(capReachedWords("Something else.")).toBe("Something else.");
});

test("the place as the tutor's where", () => {
  expect(whereOf(null)).toBeUndefined();
  expect(whereOf({ kind: "problem", id: "p1" })).toEqual({ kind: "problem", problemId: "p1" });
  expect(whereOf({ kind: "unit", id: "u1", title: "Limits" })).toEqual({ kind: "unit", unitId: "u1", title: "Limits", conceptIds: [] });
});

test("the kept conversation is cut from its oldest turns to fit kv", () => {
  const s = newTutorState("me");
  const turn = (i: number) => ({ at: i, question: "q" + i + " " + "x".repeat(2000), blocks: [{ kind: "text" as const, text: "a" }], problemId: null, hintLevel: 0 as const, gaveAnswer: false, askedForSolution: false });
  const big = { ...s, turns: Array.from({ length: 40 }, (_, i) => turn(i)) };
  const fitted = fitState(big, 20_000);
  expect(new TextEncoder().encode(JSON.stringify(fitted)).length).toBeLessThanOrEqual(20_000);
  expect(fitted.turns.at(-1)!.at).toBe(39);
  expect(fitted.turns[0]!.at).toBeGreaterThan(0);
});
