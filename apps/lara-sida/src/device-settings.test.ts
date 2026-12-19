import { expect, test } from "bun:test";
import { ModelError } from "uttag/core";
import {
  CAP_USED_LINE, chosenConnection, DEFAULT_CAP_TOKENS, DEFAULT_READ_MODEL, DEFAULT_TUTOR_MODEL, deviceFailure, hostCapSentence, hostCapWords, isModelId, KV_CAP_TOKENS, KV_CONNECTION, KV_READ_MODEL, KV_TUTOR_MODEL,
  localDay, NO_CONNECTION_LINE, readCapInput, readDeviceSettings, readUsage, usageWords,
} from "./device-settings.ts";

test("settings as kept; a value that does not read takes its default", () => {
  expect(readDeviceSettings({})).toEqual({ connection: null, readModel: DEFAULT_READ_MODEL, tutorModel: DEFAULT_TUTOR_MODEL, capTokens: DEFAULT_CAP_TOKENS });
  expect(readDeviceSettings({ [KV_CONNECTION]: "openrouter", [KV_READ_MODEL]: "google/gemini-2.5-flash", [KV_TUTOR_MODEL]: "x", [KV_CAP_TOKENS]: 5000 })).toEqual({ connection: "openrouter", readModel: "google/gemini-2.5-flash", tutorModel: DEFAULT_TUTOR_MODEL, capTokens: 5000 });
  expect(readDeviceSettings({ [KV_CONNECTION]: "Open Router", [KV_CAP_TOKENS]: -1 }).connection).toBeNull();
  expect(readDeviceSettings({ [KV_CAP_TOKENS]: 1.5 }).capTokens).toBe(DEFAULT_CAP_TOKENS);
  expect(DEFAULT_READ_MODEL).toBe("qwen/qwen3.8-27b");
  expect(DEFAULT_CAP_TOKENS).toBe(200_000);
});

test("model ids and typed numbers", () => {
  for (const ok of ["qwen/qwen3.8-27b", "mistralai/mixtral-8x7b:free", "google/gemini-2.5-flash"]) expect(isModelId(ok)).toBe(true);
  for (const bad of ["qwen", "/x", "a/b c", "https://x/y", "a/" + "b".repeat(200)]) expect(isModelId(bad)).toBe(false);
  const cases: [string, number | null][] = [["200000", 200000], ["200,000", 200000], ["200 000", 200000], ["0", 0], ["", null], ["-5", null], ["1e6", null], ["2000000000", null]];
  for (const [text, want] of cases) expect(readCapInput(text), text).toBe(want);
});

test("a chosen connection counts only while it is listed", () => {
  const list = [{ name: "openrouter" }, { name: "work" }];
  expect(chosenConnection(list, "work")).toBe("work");
  expect(chosenConnection(list, "gone")).toBeNull();
  expect(chosenConnection(list, null)).toBeNull();
});

test("the day, the kept count and its words", () => {
  expect(localDay(new Date(2026, 11, 18, 23, 59).getTime())).toBe("2026-12-18");
  expect(localDay(new Date(2026, 11, 19, 0, 1).getTime())).toBe("2026-12-19");
  expect(readUsage({ day: "2026-12-18", tokens: 12.4 })).toEqual({ day: "2026-12-18", tokens: 12 });
  expect(readUsage({ day: "yesterday", tokens: 1 })).toBeNull();
  expect(usageWords(12340, 200000)).toBe("Lära's count: 12,340 of 200,000 tokens used today. 187,660 left.");
  expect(usageWords(250000, 200000)).toBe("Lära's count: 250,000 of 200,000 tokens used today. Lära sends nothing more today.");
  expect(usageWords(0, 0)).toBe("Lära's count: 0 tokens used today. Lära's limit is 0, so nothing is sent.");
});

test("the honest line: what Zephium counts, or that it caps nothing; never a cap in money", () => {
  expect(hostCapWords(null)).toBe("This Zephium sets no cap on these calls, and there is no cap in money. Lära's own limit is the only stop.");
  expect(hostCapWords({ tokensToday: 1500, tokenCap: 2000000, requestsToday: 3, requestCap: 0 })).toBe("Zephium's own count for this connection today: 1,500 of 2,000,000 tokens, 3 requests (no request cap set). It goes back to 0 at midnight. There is no cap in money.");
  expect(hostCapWords({ tokensToday: 0, tokenCap: 0, requestsToday: 2, requestCap: 2000 })).toContain("0 tokens (no token cap set), 2 of 2,000 requests");
  expect(NO_CONNECTION_LINE).toBe("Add a connection in Zephium's Settings › Applets to read handwriting with the Mac off.");
});

test("a failure in plain words, from the error's kind; nothing of the request is quoted", () => {
  expect(deviceFailure(new ModelError({ kind: "refused-by-limits", message: "today's token cap is used up" }))).toBe(CAP_USED_LINE);
  expect(deviceFailure(new ModelError({ kind: "refused-by-limits", message: "connections.request: this connection has used its tokens for today; the cap resets at midnight, this device's time" }))).toBe("This connection has used its tokens for today; the cap resets at midnight, this device's time.");
  expect(deviceFailure(new ModelError({ kind: "refused-by-limits", message: "connections.request: this connection has made its requests for today; the cap resets at midnight, this device's time" }))).toBe("This connection has made its requests for today; the cap resets at midnight, this device's time.");
  expect(deviceFailure(new ModelError({ kind: "provider-error", status: 401, message: "the endpoint answered 401", detail: "secret" }))).toContain("key was not accepted");
  expect(deviceFailure(new ModelError({ kind: "unreachable", message: "the connection's server cannot be reached" }))).toContain("could not be reached");
  expect(deviceFailure(new ModelError({ kind: "aborted", message: "x" }))).toBe("Stopped.");
});

test("Zephium's over-cap sentence is shown as it is, its call name taken off; other words are not taken for it", () => {
  const cases: [string, string | null][] = [
    ["connections.request: this connection has used its tokens for today; the cap resets at midnight, this device's time", "This connection has used its tokens for today; the cap resets at midnight, this device's time."],
    ["connections.request: this connection has made its requests for today; the cap resets at midnight, this device's time", "This connection has made its requests for today; the cap resets at midnight, this device's time."],
    ["connections.request: today's use could not be saved", null],
    ["today's token cap is used up", null],
    ["connections.request: this connection has used its tokens for today; the cap resets at midnight, this device's time and more", null],
    ["", null],
  ];
  for (const [words, want] of cases) expect(hostCapSentence(words), words).toBe(want);
  expect(deviceFailure(new ModelError({ kind: "refused-by-limits", message: "something else" }))).toBe(CAP_USED_LINE);
});
