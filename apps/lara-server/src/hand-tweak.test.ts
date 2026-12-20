import { expect, test } from "bun:test";
import type { Model as BlickaModel } from "blicka";
import { BUILTIN_HAND } from "handstil";
import { fakeModel, type FakeStep, ModelError } from "uttag";
import { API_HAND_TWEAK, checkTweakReply, createHandTweakApi, tweakTask } from "./hand-tweak.ts";

const reply = (json: unknown, costUsd?: number) => ({ text: JSON.stringify(json), json, usage: { inputTokens: 100, outputTokens: 20, ...(costUsd !== undefined ? { costUsd } : {}) } });

function setup(script: FakeStep[], ready = true) {
  const model = fakeModel(script);
  const lines: string[] = [];
  const api = createHandTweakApi({
    agent: () => (ready ? { ready: true as const, model: model as unknown as BlickaModel } : { ready: false as const, why: "no model chosen" }),
    log: (l) => lines.push(l),
  });
  const post = async (body: unknown, path = API_HAND_TWEAK) => {
    const r = await api.post(path, typeof body === "string" ? body : JSON.stringify(body));
    return r === null ? null : { status: r.status, body: (await r.json()) as Record<string, unknown> };
  };
  return { model, post, lines };
}

const GOOD = { explain: "Your a is a little flatter now, and words sit further apart.", tweaks: [{ glyph: "a", tweak: "rounder", steps: -1 }, { glyph: null, tweak: "word-gap", steps: 2 }] };

test("words become bounded tweaks for the hand sent, with what the call cost", async () => {
  const s = setup([reply(GOOD, 0.0021)]);
  const r = (await s.post({ say: "the a is too round, more space between words", hand: BUILTIN_HAND, glyph: "a" }))!;
  expect(r.status).toBe(200);
  expect(r.body.tweaks).toEqual(GOOD.tweaks);
  expect(r.body.explain).toBe(GOOD.explain);
  expect(r.body.cost).toEqual({ usd: 0.0021, calls: 1, unknownCalls: 0, kind: "reported" });
  const req = s.model.requests[0]!;
  expect(req.json?.name).toBe("handstil_tweaks");
  const text = req.messages[0]!.parts[0]!;
  expect(text.type === "text" && text.text.includes('looking at the letter "a"')).toBe(true);
  expect(text.type === "text" && text.text.includes("the a is too round")).toBe(true);
});

test("a reply outside the vocabulary gets one repair round naming the problems; both calls are counted", async () => {
  const s = setup([reply({ explain: "x", tweaks: [{ glyph: "a", tweak: "bolder", steps: 5 }] }, 0.001), reply(GOOD, 0.002)]);
  const r = (await s.post({ say: "rounder a", hand: BUILTIN_HAND }))!;
  expect(r.status).toBe(200);
  expect(s.model.requests.length).toBe(2);
  const fix = s.model.requests[1]!.messages[2]!.parts[0]!;
  expect(fix.type === "text" && fix.text.includes("tweak must be one of")).toBe(true);
  expect(r.body.cost).toEqual({ usd: 0.003, calls: 2, unknownCalls: 0, kind: "reported" });
});

test("still wrong after the repair: 502, and the log names no model words", async () => {
  const bad = reply({ explain: "x", tweaks: [{ glyph: "€", tweak: "wider", steps: 1 }] });
  const s = setup([bad, bad]);
  const r = (await s.post({ say: "wider", hand: BUILTIN_HAND }))!;
  expect(r.status).toBe(502);
  expect(s.lines).toEqual(["lara-server: a hand tweak failed (malformed)"]);
});

test("no agent set up: 503 with why; the spending cap: 402; bad input: 400 and 422; other paths: not this route", async () => {
  expect((await setup([], false).post({ say: "x", hand: BUILTIN_HAND }))!.status).toBe(503);
  const capped = setup([new ModelError({ kind: "refused-by-limits", message: "cap" })]);
  expect((await capped.post({ say: "x", hand: BUILTIN_HAND }))!.status).toBe(402);
  const s = setup([]);
  expect((await s.post("not json"))!.status).toBe(400);
  expect((await s.post({ say: "", hand: BUILTIN_HAND }))!.status).toBe(400);
  expect((await s.post({ say: "x".repeat(1001), hand: BUILTIN_HAND }))!.status).toBe(400);
  expect((await s.post({ say: "x", hand: { format: "nope" } }))!.status).toBe(422);
  expect(await s.post({ say: "x", hand: BUILTIN_HAND }, "/api/hand/advise")).toBeNull();
  expect(s.model.requests.length).toBe(0);
});

test("a cost the model does not report is said to be unknown", async () => {
  const s = setup([reply(GOOD)]);
  expect((await s.post({ say: "x", hand: BUILTIN_HAND }))!.body.cost).toEqual({ usd: null, calls: 1, unknownCalls: 1, kind: "reported" });
});

test("the check maps a sign to its key and keeps the explain short", () => {
  const c = checkTweakReply({ explain: " a   b ", tweaks: [{ glyph: "∫", tweak: "wider", steps: 1 }] }, BUILTIN_HAND);
  expect(c).toEqual({ ok: true, value: { explain: "a b", tweaks: [{ glyph: "integral", tweak: "wider", steps: 1 }] } });
  expect(checkTweakReply(null, BUILTIN_HAND).ok).toBe(false);
  expect(tweakTask(BUILTIN_HAND, "hi", null)).not.toContain("looking at");
});
