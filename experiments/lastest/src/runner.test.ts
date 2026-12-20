import { describe, expect, test } from "bun:test";
import { emptyStyle, type StyleSheet } from "blicka";
import { fakeModel, memoryLedger, type Model, ModelError, type Request, type Response } from "uttag";
import type { Contestant, DirectRead } from "./contestants.ts";
import { type IntentStore, memoryIntents } from "./intents.ts";
import { memoryResults } from "./results.ts";
import { IntentError, planTasks, run } from "./runner.ts";
import { scoreRun } from "./scoring.ts";
import { itemOf } from "./testing.ts";

function reply(blocks: ReadonlyArray<Record<string, unknown>>, costUsd = 0.01): Response {
  const body = { blocks: blocks.map((b) => ({ kind: "math", text: null, latex: null, label: null, box: null, doubt: 0, doubts: [], why: null, ...b })) };
  return { text: JSON.stringify(body), json: body, usage: { inputTokens: 10, outputTokens: 5, costUsd }, model: "steady" };
}

/** A model that answers every call with the same reading and keeps the requests. */
function steadyModel(costUsd = 0.01): { model: Model; requests: Request[] } {
  const requests: Request[] = [];
  const answer = reply([{ kind: "text", text: "Solve" }, { kind: "math", latex: "x^2=4" }], costUsd);
  return {
    requests,
    model: {
      id: "steady",
      async complete(request) {
        requests.push(request);
        return answer;
      },
    },
  };
}

function clock(step = 1500): () => number {
  let t = 1_000_000;
  return () => (t += step);
}

const items = [
  itemOf("own-page-01", [{ kind: "text", text: "SECRET-TRUTH-ONE" }]),
  itemOf("own-page-02", [{ kind: "math", latex: "SECRET-TRUTH-TWO" }]),
];

function directFake(): { read: DirectRead; seen: unknown[] } {
  const seen: unknown[] = [];
  return {
    seen,
    read: async (input) => {
      seen.push(input);
      return { blocks: [{ kind: "text", text: "Solve", doubt: 0, doubts: [] }], usage: { inputTokens: 0, outputTokens: 0, costUsd: 0.002 }, model: "direct-1" };
    },
  };
}

describe("run", () => {
  test("contestants get the image only: no truth, no item id", async () => {
    const m = steadyModel();
    const d = directFake();
    const contestants: Contestant[] = [
      { kind: "blicka", name: "cheap", makeModel: () => m.model, estimateUsdPerPage: 0.01 },
      { kind: "direct", name: "mathpix", read: d.read, estimateUsdPerPage: 0.002 },
    ];
    const results = memoryResults();
    const out = await run({ items, contestants, seed: 1, ledger: memoryLedger(), onLedgerError: () => {}, intents: memoryIntents(), results, now: clock() });
    expect(out).toMatchObject({ status: "done", total: 4, ran: 4, failed: 0 });
    const sent = JSON.stringify(m.requests) + JSON.stringify(d.seen);
    for (const secret of ["SECRET", "own-page", "truth"]) expect(sent).not.toContain(secret);
    expect(d.seen[0]).toEqual({ image: { mediaType: "image/png", data: expect.any(Uint8Array) } });
    expect(Object.keys(d.seen[0] as object)).toEqual(["image"]);
    const tags = m.requests.map((r) => r.tag ?? "");
    expect(tags.every((t) => /^lastest\|plain\|cheap\|page-[0-9a-f]{12}$/.test(t))).toBe(true);
  });

  test("records the reading, the cost and the time from the clock", async () => {
    const m = steadyModel(0.03);
    const results = memoryResults();
    await run({
      items: items.slice(0, 1),
      contestants: [{ kind: "blicka", name: "cheap", makeModel: () => m.model, estimateUsdPerPage: 0.01 }],
      seed: 1, ledger: memoryLedger(), onLedgerError: () => {}, intents: memoryIntents(), results, now: clock(1500),
    });
    const line = results.all[0]!;
    expect(line).toMatchObject({ outcome: "ok", itemId: "own-page-01", condition: "plain", contestant: "cheap", costUsd: 0.03, costKnown: true, inputTokens: 10, outputTokens: 5 });
    expect(line.ms).toBeGreaterThan(0);
    expect(line.ms % 1500).toBe(0);
    expect(line.blocks?.map((b) => b.text ?? b.latex)).toEqual(["Solve", "x^2=4"]);
  });

  test("the order is shuffled by the seed and the same for the same seed", () => {
    const many = Array.from({ length: 12 }, (_, i) => itemOf(`p-${i}`, [{ kind: "text", text: "a" }]));
    const contestants: Contestant[] = [{ kind: "blicka", name: "a", makeModel: () => steadyModel().model, estimateUsdPerPage: 0.01 }];
    const order = (seed: number) => planTasks({ items: many, contestants, seed, withStyle: false }).map((t) => t.key);
    expect(order(1)).toEqual(order(1));
    expect(order(1)).not.toEqual(order(2));
    expect(order(1)).not.toEqual(many.map((i) => `plain|a|${i.id}`));
  });

  test("stops before a call when the ledger total plus the estimate would pass the cap", async () => {
    const ledger = memoryLedger();
    await ledger.record({ at: 0, model: "earlier", inputTokens: 0, outputTokens: 0, costUsd: 9.995, outcome: "ok" });
    const m = steadyModel();
    const results = memoryResults();
    const out = await run({
      items,
      contestants: [{ kind: "blicka", name: "cheap", makeModel: () => m.model, estimateUsdPerPage: 0.01 }],
      seed: 1, ledger, onLedgerError: () => {}, intents: memoryIntents(), results, now: clock(),
    });
    expect(out.status).toBe("cap-reached");
    expect(m.requests).toHaveLength(0);
    expect(results.all).toHaveLength(0);
    // This package's own check stopped it: uttag's limits, which record a refusal, were not reached.
    expect((await ledger.entries()).map((e) => e.outcome)).toEqual(["ok"]);
  });

  test("uttag's limits refuse a call inside a reading that would pass the cap", async () => {
    // The first reply is malformed and costs 0.04; blicka asks again, which the limits refuse.
    const model = fakeModel([{ text: "not json", usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.04 } }, reply([{ latex: "x" }])], { id: "m" });
    const results = memoryResults();
    const out = await run({
      items: items.slice(0, 1),
      contestants: [{ kind: "blicka", name: "cheap", makeModel: () => model, estimateUsdPerPage: 0.02 }],
      capUsd: 0.05, seed: 1, ledger: memoryLedger(), onLedgerError: () => {}, intents: memoryIntents(), results, now: clock(),
    });
    expect(out.status).toBe("cap-reached");
    expect(model.requests).toHaveLength(1);
    expect(out.spentUsd).toBeCloseTo(0.04);
  });

  test("a resumed run pays nothing twice", async () => {
    const ledger = memoryLedger();
    const results = memoryResults();
    const first = steadyModel();
    const contestants = (model: Model): Contestant[] => [{ kind: "blicka", name: "cheap", makeModel: () => model, estimateUsdPerPage: 0.01 }];
    await run({ items: items.slice(0, 1), contestants: contestants(first.model), seed: 1, ledger, onLedgerError: () => {}, intents: memoryIntents(), results, now: clock() });
    // A paid call whose line was never written: the second item's tag is in the ledger.
    const lost = planTasks({ items, contestants: contestants(first.model), seed: 1, withStyle: false }).find((t) => t.item.id === "own-page-02")!;
    await ledger.record({ at: 5, tag: lost.tag, model: "steady", inputTokens: 3, outputTokens: 2, costUsd: 0.02, outcome: "ok" });
    const second = steadyModel();
    const out = await run({ items, contestants: contestants(second.model), seed: 1, ledger, onLedgerError: () => {}, intents: memoryIntents(), results, now: clock() });
    expect(second.requests).toHaveLength(0);
    expect(out).toMatchObject({ skipped: 1, failed: 1, ran: 0 });
    expect(results.all.map((l) => l.outcome)).toEqual(["ok", "lost"]);
    expect(results.all[1]!.costUsd).toBe(0.02);
  });

  test("a failed reading is kept as failed with its kind only, and not tried again", async () => {
    const model = fakeModel([new ModelError({ kind: "provider-error", status: 500, message: "the endpoint answered 500", detail: "SECRET body" })], { id: "m" });
    const results = memoryResults();
    const ledger = memoryLedger();
    const options = {
      items: items.slice(0, 1),
      contestants: [{ kind: "blicka" as const, name: "cheap", makeModel: () => model, estimateUsdPerPage: 0.01 }],
      seed: 1, ledger, onLedgerError: () => {}, intents: memoryIntents(), results, now: clock(),
    };
    await run(options);
    // A 500 turned the request away before it ran: it cost nothing, and that is known (uttag's limits).
    expect(results.all[0]).toMatchObject({ outcome: "failed", error: "ModelError:provider-error", costUsd: 0, costKnown: true });
    expect(JSON.stringify(results.all)).not.toContain("SECRET");
    await run(options);
    expect(model.requests).toHaveLength(1);
  });

  test("a style sheet adds a second condition, for blicka contestants only", async () => {
    const m = steadyModel();
    const d = directFake();
    const style: StyleSheet = { ...emptyStyle(), notes: ["STYLE-NOTE: writes x as two curves"] };
    const results = memoryResults();
    await run({
      items: items.slice(0, 1),
      contestants: [
        { kind: "blicka", name: "cheap", makeModel: () => m.model, estimateUsdPerPage: 0.01 },
        { kind: "direct", name: "mathpix", read: d.read, estimateUsdPerPage: 0.002 },
      ],
      style, seed: 1, ledger: memoryLedger(), onLedgerError: () => {}, intents: memoryIntents(), results, now: clock(),
    });
    expect(results.all.map((l) => l.key).sort()).toEqual(["plain|cheap|own-page-01", "plain|mathpix|own-page-01", "style|cheap|own-page-01"]);
    const withNote = m.requests.filter((r) => JSON.stringify(r).includes("STYLE-NOTE"));
    expect(withNote).toHaveLength(1);
    expect(withNote[0]!.tag).toStartWith("lastest|style|");
    expect(d.seen).toHaveLength(1);
  });
});

/** A call that never returns, as when the process is killed mid-call; `started` resolves once it is sent. */
function dying(): { started: Promise<void>; model: Model; read: DirectRead; sent: () => number } {
  let sent = 0;
  let begin!: () => void;
  const started = new Promise<void>((r) => (begin = r));
  const hang = <T>(): Promise<T> => {
    sent++;
    begin();
    return new Promise<T>(() => {});
  };
  return { started, sent: () => sent, model: { id: "dying", complete: () => hang<Response>() }, read: () => hang() };
}

describe("a run stopped in the middle of a call", () => {
  const blicka = (model: Model, estimate = 0.01): Contestant[] => [{ kind: "blicka", name: "cheap", makeModel: () => model, estimateUsdPerPage: estimate }];
  const direct = (read: DirectRead, estimate = 0.002): Contestant[] => [{ kind: "direct", name: "mathpix", read, estimateUsdPerPage: estimate }];

  for (const kind of ["model", "mathpix"] as const) {
    test(`a ${kind} call: the resume reports it possibly paid, does not send it, and counts its estimate`, async () => {
      const ledger = memoryLedger();
      const intents = memoryIntents();
      const results = memoryResults();
      const d = dying();
      const contestants = kind === "model" ? blicka(d.model) : direct(d.read);
      void run({ items: items.slice(0, 1), contestants, seed: 1, ledger, intents, onLedgerError: () => {}, results, now: clock() });
      await d.started;
      // The intent was on disk before the call; nothing else was written.
      expect(intents.all).toHaveLength(1);
      expect(intents.all[0]).toMatchObject({ itemId: "own-page-01", condition: "plain", estimateUsd: kind === "model" ? 0.01 : 0.002 });
      expect(await ledger.entries()).toHaveLength(0);

      const lost: Array<{ task: string; possiblyPaidUsd: number }> = [];
      const m = steadyModel();
      const f = directFake();
      const again = kind === "model" ? blicka(m.model) : direct(f.read);
      const out = await run({ items: items.slice(0, 1), contestants: again, seed: 1, ledger, intents, onLedgerError: () => {}, results, now: clock(), onLost: (e) => lost.push(e) });
      expect(m.requests.length + f.seen.length).toBe(0);
      expect(out).toMatchObject({ lost: 1, ran: 0, failed: 1 });
      expect(out.spentUsd).toBeCloseTo(kind === "model" ? 0.01 : 0.002);
      expect(lost).toHaveLength(1);
      expect(lost[0]!.task).not.toContain("own-page");
      expect(results.all[0]).toMatchObject({ outcome: "lost", costKnown: false });
      expect(results.all[0]!.costUsd).toBeCloseTo(kind === "model" ? 0.01 : 0.002);

      // A third run neither sends it nor reports it again.
      const third = await run({ items: items.slice(0, 1), contestants: again, seed: 1, ledger, intents, onLedgerError: () => {}, results, now: clock(), onLost: (e) => lost.push(e) });
      expect(third).toMatchObject({ skipped: 1, lost: 0 });
      expect(m.requests.length + f.seen.length).toBe(0);
    });
  }

  test("the estimate of a call that may have been paid holds against the cap", async () => {
    const ledger = memoryLedger();
    const intents = memoryIntents();
    const results = memoryResults();
    const d = dying();
    void run({ items, contestants: direct(d.read, 0.02), capUsd: 0.03, seed: 1, ledger, intents, onLedgerError: () => {}, results, now: clock() });
    await d.started;
    const f = directFake();
    const out = await run({ items, contestants: direct(f.read, 0.02), capUsd: 0.03, seed: 1, ledger, intents, onLedgerError: () => {}, results, now: clock() });
    // 0.02 possibly paid plus 0.02 for the other page would pass 0.03: nothing is sent.
    expect(out.status).toBe("cap-reached");
    expect(f.seen).toHaveLength(0);
  });

  test("with retryLost it is read again, and the new reading replaces the lost one", async () => {
    const ledger = memoryLedger();
    const intents = memoryIntents();
    const results = memoryResults();
    const d = dying();
    void run({ items: items.slice(0, 1), contestants: blicka(d.model), seed: 1, ledger, intents, onLedgerError: () => {}, results, now: clock() });
    await d.started;
    await run({ items: items.slice(0, 1), contestants: blicka(steadyModel().model), seed: 1, ledger, intents, onLedgerError: () => {}, results, now: clock() });
    expect(results.all.map((l) => l.outcome)).toEqual(["lost"]);
    const m = steadyModel();
    const out = await run({ items: items.slice(0, 1), contestants: blicka(m.model), seed: 1, ledger, intents, onLedgerError: () => {}, results, now: clock(), retryLost: true });
    expect(m.requests).toHaveLength(1);
    expect(out).toMatchObject({ ran: 1, lost: 0 });
    expect(results.all.map((l) => l.outcome)).toEqual(["lost", "ok"]);
    expect(scoreRun({ items: items.slice(0, 1), results: results.all }).map((s) => s.outcome)).toEqual(["ok"]);
    // The first call's estimate still counts: it may have been paid.
    expect(out.spentUsd).toBeCloseTo(0.02);
  });

  test("a model call whose intent cannot be written is not sent, and the run stops", async () => {
    const broken: IntentStore = { lines: async () => [], append: async () => { throw new Error("disk full"); } };
    for (const kind of ["model", "mathpix"] as const) {
      const m = steadyModel();
      const f = directFake();
      const contestants = kind === "model" ? blicka(m.model) : direct(f.read);
      const e = await run({ items: items.slice(0, 1), contestants, seed: 1, ledger: memoryLedger(), intents: broken, onLedgerError: () => {}, results: memoryResults(), now: clock() }).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(IntentError);
      expect(m.requests.length + f.seen.length).toBe(0);
    }
  });
});
