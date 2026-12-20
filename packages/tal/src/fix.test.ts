import { describe, expect, test } from "bun:test";
import { align, checkFix, fixPrompt, readFixAnswer, runFix, tokensOf, type ChatClient } from "./fix.ts";

const fix = (text: string, changes: unknown[] = []): string => JSON.stringify({ text, changes });

describe("checkFix: good fixes pass", () => {
  const cases: [string, string, string][] = [
    ["a name misheard", "by the koshi schwarts inequality the sum is bounded", "By the Cauchy–Schwarz inequality, the sum is bounded."],
    ["punctuation and capitals only", "so the limit is zero right", "So the limit is zero, right?"],
    ["nothing to fix", "the integral converges", "the integral converges"],
    ["maths clearly dictated", "we get x squared plus two x plus one", "We get $x^2 + 2x + 1$."],
    ["a Swedish term spelled as the page does", "egen värdet är lamda", "Egenvärdet är lambda."],
    ["numbers as digits", "take three steps then two more", "Take 3 steps, then 2 more."],
    ["a short utterance with one fix", "rieman sum", "Riemann sum"],
    ["Swedish negation kept", "det här är inte konvergent", "Det här är inte konvergent."],
    ["a run-on split by punctuation", "the series converges it is absolutely convergent too", "The series converges. It is absolutely convergent too."],
  ];
  for (const [name, raw, fixed] of cases) {
    test(name, () => {
      const r = checkFix(raw, fix(fixed));
      expect(r).toEqual({ accepted: true, text: fixed, changes: [] });
    });
  }
});

describe("checkFix: drifting fixes are refused and the raw text kept", () => {
  const cases: [string, string, string, string][] = [
    ["adds a sentence", "the derivative of sine is cosine", "The derivative of sine is cosine. This follows from the limit definition.", "the fix added"],
    ["answers the question", "what is the derivative of x squared", "The derivative of $x^2$ is $2x$.", "the fix"],
    ["rewrites the meaning", "the series converges slowly", "The sequence diverges quickly.", "the fix changed too many words"],
    ["drops a negation", "this is not continuous at zero", "This is continuous at zero.", "the fix changed a negation"],
    ["adds a negation", "the matrix is invertible", "The matrix is not invertible.", "the fix changed a negation"],
    ["changes a number", "take three steps", "Take 4 steps.", "the fix changed a number"],
    ["summarises", "so first we take the limit and then we look at what happens when n gets very large and it goes to zero", "The limit is zero.", "the fix changed too many words"],
    ["empty", "some words here", "", "the fix was empty"],
    ["maths not dictated", "the proof uses induction on the length", "The proof uses $\\sum_{k=1}^n k$.", "the fix changed too many words"],
  ];
  for (const [name, raw, fixed, reason] of cases) {
    test(name, () => {
      const r = checkFix(raw, fix(fixed));
      expect(r.accepted).toBe(false);
      expect(r.text).toBe(raw);
      if (!r.accepted) expect(r.reason.startsWith(reason)).toBe(true);
    });
  }

  test("an answer that does not read", () => {
    expect(checkFix("a b c", "Sure! Here is the text: a b c")).toEqual({ accepted: false, reason: "the fix did not read", text: "a b c" });
    expect(checkFix("a b c", JSON.stringify({ text: "a b c", changes: [{ from: 1 }] }))).toEqual({ accepted: false, reason: "the fix did not read", text: "a b c" });
  });

  test("nothing to fix", () => {
    expect(checkFix("  ", fix("hello")).accepted).toBe(false);
  });
});

describe("the answer's form", () => {
  test("strict JSON, with at most one code fence", () => {
    expect(readFixAnswer('{"text":"a","changes":[]}')).toEqual({ text: "a", changes: [] });
    expect(readFixAnswer('\u0060\u0060\u0060json\n{"text":"a","changes":[]}\n\u0060\u0060\u0060')).toEqual({ text: "a", changes: [] });
    expect(readFixAnswer('Here: {"text":"a"}')).toBeNull();
    expect(readFixAnswer('{"text":"a"}')).toEqual({ text: "a", changes: [] });
  });

  test("changes are carried through", () => {
    const changes = [{ from: "koshi", to: "Cauchy", why: "name on the page" }];
    const r = checkFix("koshi said so", fix("Cauchy said so.", changes));
    expect(r).toEqual({ accepted: true, text: "Cauchy said so.", changes });
  });
});

describe("tokens and alignment", () => {
  test("maths spans are one token; sentences are counted", () => {
    const t = tokensOf("We get $x^2 + 1$. Then stop!");
    expect(t.map((x) => x.t)).toEqual(["we", "get", "\u0000x^2+1", "then", "stop"]);
    expect(t.map((x) => x.sentence)).toEqual([0, 0, 0, 1, 1]);
  });

  test("a maths span takes a run of spoken maths words at no cost", () => {
    const a = align(["x", "squared", "plus", "one"], ["\u0000x^2+1"]);
    expect(a.edits).toBe(0);
    expect(a.absorbed).toEqual([true, true, true, true]);
  });

  test("a maths span cannot take ordinary words", () => {
    expect(align(["the", "proof", "uses", "induction"], ["the", "proof", "uses", "\u0000\\sum"]).edits).toBe(1);
    expect(align(["induction", "on", "length"], ["\u0000\\sum"]).edits).toBe(3);
  });

  test("a maths span must say what the words said: its letters and numbers among them", () => {
    expect(align(["squared"], ["\u00002x"]).edits).toBe(1);
    expect(align(["sum", "from", "k", "equals", "one", "to", "n", "of", "k"], ["\u0000\\sum_{k=1}^nk"]).edits).toBe(0);
  });

  test("a spelling fix is half an edit; two words heard as one is one", () => {
    expect(align(["lamda"], ["lambda"]).edits).toBe(0.5);
    expect(align(["schrodinger"], ["schrödinger"]).edits).toBe(0.5);
    expect(align(["egen", "värdet"], ["egenvärdet"]).edits).toBe(1);
    expect(align(["converges"], ["diverges"]).edits).toBe(1);
  });

  test("number words match digits", () => {
    expect(align(["three", "steps"], ["3", "steps"]).edits).toBe(0);
  });
});

describe("fixPrompt", () => {
  test("names the terms, the language and the transcript; the system forbids new content", () => {
    const p = fixPrompt({ raw: "koshi said so", terms: ["Cauchy", "Riemann"], language: "en" });
    expect(p.user).toBe("Language: en\nPage terms: Cauchy, Riemann\nTranscript (between the markers):\n<<<\nkoshi said so\n>>>");
    expect(p.system).toContain("Never change the meaning");
    expect(p.system).toContain("JSON only");
    expect(fixPrompt({ raw: "x", terms: [] }).user.startsWith("Page terms: (none)")).toBe(true);
  });
});

describe("runFix with a fake chat client", () => {
  const client = (answer: string | Error, usage = { inputTokens: 500, outputTokens: 40 } as { inputTokens: number; outputTokens: number; costUsd?: number }): ChatClient & { asked: unknown[] } => {
    const asked: unknown[] = [];
    return {
      asked,
      async complete(request) {
        asked.push(request);
        if (answer instanceof Error) throw answer;
        return { text: answer, usage, model: "fake/fixer" };
      },
    };
  };

  test("a good fix is used, with its cost from the price", async () => {
    const c = client(fix("By Cauchy–Schwarz it holds."));
    const r = await runFix(c, { raw: "by koshi schwarts it holds", terms: ["Cauchy–Schwarz"] }, { per: "token", inputPerMTokUsd: 1, outputPerMTokUsd: 4 });
    expect(r.result).toBe("fixed");
    expect(r.text).toBe("By Cauchy–Schwarz it holds.");
    expect(r.cost).toEqual({ usd: (500 * 1 + 40 * 4) / 1e6, kind: "estimated", inputTokens: 500, outputTokens: 40 });
    expect((c.asked[0] as { temperature: number; tag: string }).temperature).toBe(0);
    expect((c.asked[0] as { tag: string }).tag).toBe("speech-fix");
  });

  test("a reported cost wins over the price", async () => {
    const r = await runFix(client(fix("Hello."), { inputTokens: 1, outputTokens: 1, costUsd: 0.0002 }), { raw: "hello", terms: [] }, { per: "token", inputPerMTokUsd: 1, outputPerMTokUsd: 1 });
    expect(r.cost).toEqual({ usd: 0.0002, kind: "reported", inputTokens: 1, outputTokens: 1 });
  });

  test("a drifting fix keeps the raw text", async () => {
    const r = await runFix(client(fix("The derivative is 2x. Also, remember the chain rule.")), { raw: "the derivative is two x", terms: [] }, { per: "subscription" });
    expect(r.result).toBe("kept");
    expect(r.text).toBe("the derivative is two x");
    expect(r.cost.kind).toBe("subscription");
  });

  test("a failed call keeps the raw text", async () => {
    const r = await runFix(client(new Error("boom")), { raw: "hello there", terms: [] }, { per: "unknown" });
    expect(r).toEqual({ text: "hello there", changes: [], result: "failed", reason: "the fixing call failed", cost: { usd: null, kind: "unknown" } });
  });
});
