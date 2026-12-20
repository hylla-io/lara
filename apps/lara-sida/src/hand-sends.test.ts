import { expect, test } from "bun:test";
import type { JobView } from "./models-data.ts";
import { paidWords, sendsWords } from "./hand-sends.ts";

const job = (o: Partial<JobView>): JobView => ({
  job: "agent", title: "The agent on the page", routes: [], route: "openrouter", where: "On your Mac, through OpenRouter", model: "anthropic/claude-sonnet-5.5", name: "Claude Sonnet 5.5",
  price: { kind: "list", words: "$3 in, $15 out per million tokens", checked: "2026-12-01", unverified: false }, sends: "Your words go to Anthropic through OpenRouter.", fallbacks: null, providers: null,
  allowedProviders: [], spend: null, spendKind: "reported", saved: true, applies: "now", editable: true, changeIn: null, think: null, ...o,
});
const WHAT = "Your words and your hand's shapes go to";

test("one plain line: the model by its name and how it is paid; never its id, its route or a price figure", () => {
  const w = sendsWords(WHAT, job({}));
  expect(w.line).toBe("Your words and your hand's shapes go to Claude Sonnet 5.5, paid per use.");
  expect(w.line).not.toMatch(/\/|\$|OpenRouter/);
  // The rest is behind the disclosure: what goes where, the route, the price list.
  expect(w.more).toEqual(["Your words go to Anthropic through OpenRouter.", "On your Mac, through OpenRouter", "Price: $3 in, $15 out per million tokens · checked 2026-12-01"]);
});

test("a model with no catalog name is named in words, not by its id", () => {
  expect(sendsWords(WHAT, job({ name: null, model: "qwen/qwen3.8-27b" })).line).not.toContain("qwen/");
});

test("how it is paid, in words", () => {
  expect(paidWords({ kind: "subscription", words: "", checked: null, unverified: false })).toBe(", on your subscription");
  expect(paidWords({ kind: "free", words: "", checked: null, unverified: false })).toBe(", free");
  expect(paidWords({ kind: "unknown", words: "Price not known", checked: null, unverified: false })).toBe("");
});

test("no model, or no answer from the Mac: the line says where to choose one", () => {
  expect(sendsWords(WHAT, job({ model: null })).line).toBe("No model is chosen for this yet. Choose one in Settings › Models.");
  expect(sendsWords("The photo goes to", null)).toEqual({ line: "The photo goes to the model chosen in Settings › Models.", more: [] });
});
