import { describe, expect, test } from "bun:test";
import { type Choice, type JobView, modelChoice, moveProvider, parseModels, providersChoice } from "./models-data.ts";
import { createModelChanges } from "./models-queue.ts";

const job = (name: string, model: string, saved = false) => ({
  job: name,
  title: name,
  routes: [{ route: "openrouter", words: "Through OpenRouter", options: [], other: true }],
  route: "openrouter",
  model,
  providers: ["wafer", "sail-research", "together"],
  allowedProviders: ["wafer", "sail-research", "together"],
  saved,
  editable: true,
});

/** A server that answers each PUT only when told, and a device that keeps in memory. */
function setUp(here: Record<string, Choice> = {}) {
  let server: JobView[] = parseModels({ jobs: [job("tutor", "v/start"), job("explainer", "v/start"), job("meaning", "v/start")] });
  let kept = here;
  const asked: { job: string; choice: Choice | null; answer: (refusal?: string) => void }[] = [];
  const shown: string[] = [];
  const waiters: { n: number; go: () => void }[] = [];
  const changes = createModelChanges({
    send: (name, choice) =>
      new Promise((resolve) => {
        asked.push({
          job: name,
          choice,
          answer: (refusal) => {
            if (refusal !== undefined) return resolve({ ok: false, words: refusal });
            server = server.map((j) => (j.job === name ? { ...j, model: choice?.model ?? "v/start", providers: choice?.providers ?? j.providers, saved: choice !== null } : j));
            resolve({ ok: true, jobs: server });
          },
        });
        for (const w of waiters) if (asked.length >= w.n) w.go();
      }),
    local: () => ({ ...kept }),
    keep: async (all) => {
      kept = all;
      return true;
    },
    saving: (name) => shown.push("saving " + name),
    draw: (name) => shown.push("draw " + name),
  });
  changes.setJobs(server);
  return {
    changes,
    asked,
    shown,
    kept: () => kept,
    keptElsewhere: (all: Record<string, Choice>) => void (kept = all),
    model: (name: string) => server.find((j) => j.job === name)!.model,
    /** The n-th PUT, once it is sent. */
    async put(n: number) {
      if (asked.length < n) await new Promise<void>((go) => waiters.push({ n, go }));
      return asked[n - 1]!;
    },
  };
}
const to = (model: string) => (now: JobView): Choice => modelChoice(now, model);
const sooner = (now: JobView): Choice => providersChoice(now, moveProvider(now.providers!, "together", -1));

describe("changes in Settings › Models, pressed before the one before is answered", () => {
  test("two moves of a provider are sent in order, the second from the first's result; the row is drawn once", async () => {
    const s = setUp();
    const both = [s.changes.change("tutor", sooner), s.changes.change("tutor", sooner)];
    const first = await s.put(1);
    expect(first.choice?.providers).toEqual(["wafer", "together", "sail-research"]);
    expect(s.asked.length).toBe(1);
    first.answer();
    const second = await s.put(2);
    expect(second.choice?.providers).toEqual(["together", "wafer", "sail-research"]);
    expect(s.shown).toEqual(["saving tutor", "saving tutor"]);
    second.answer();
    await Promise.all(both);
    expect(s.shown).toEqual(["saving tutor", "saving tutor", "draw tutor"]);
    // Both presses are one change to the person: the other devices would go back to the choice before the first.
    expect(s.changes.said("tutor")).toEqual({ words: "Saved for all your devices.", offer: "only-here", before: null });
  });

  test("Only on this device keeps the change that waited, and gives the others the one before it; pressed twice it is done once", async () => {
    const s = setUp();
    const one = s.changes.change("tutor", to("v/one"));
    (await s.put(1)).answer();
    await one;
    const rest = [s.changes.change("tutor", to("v/two")), s.changes.onlyHere("tutor"), s.changes.onlyHere("tutor")];
    (await s.put(2)).answer();
    const back = await s.put(3);
    expect(back.choice?.model).toBe("v/one");
    back.answer();
    await Promise.all(rest);
    expect([s.kept().tutor?.model, s.model("tutor"), s.asked.length]).toEqual(["v/two", "v/one", 3]);
  });

  test("Use everywhere takes only its own job out of what the device keeps at that moment, and only once the server has it", async () => {
    const s = setUp({ tutor: { model: "v/mine" }, explainer: { model: "v/old" } });
    const shared = s.changes.everywhere("tutor");
    const put = await s.put(1);
    expect(s.kept().tutor?.model).toBe("v/mine");
    // Another page of this device keeps a choice for another job meanwhile.
    s.keptElsewhere({ ...s.kept(), explainer: { model: "v/new" } });
    put.answer();
    await shared;
    expect(s.kept()).toEqual({ explainer: { model: "v/new" } });
  });

  test("Use everywhere refused: the device keeps its choice, and the row says why", async () => {
    const s = setUp({ tutor: { model: "v/mine" } });
    const shared = s.changes.everywhere("tutor");
    (await s.put(1)).answer("Not allowed.");
    await shared;
    expect(s.kept()).toEqual({ tutor: { model: "v/mine" } });
    expect(s.changes.said("tutor")?.words).toBe("Not allowed.");
  });

  test("a change refused: what the same row had waiting is dropped and said so; another job's change goes on; the row works again", async () => {
    const s = setUp();
    const all = [s.changes.change("tutor", to("v/bad")), s.changes.change("tutor", to("v/after")), s.changes.onlyHere("tutor"), s.changes.change("explainer", to("v/other"))];
    (await s.put(1)).answer("Not allowed.");
    const other = await s.put(2);
    expect(other.job).toBe("explainer");
    other.answer();
    await Promise.all(all);
    expect(s.changes.said("tutor")).toEqual({ words: "Not allowed. What you chose after it was not kept either.", offer: null, before: null });
    expect([s.model("tutor"), s.model("explainer"), s.kept()]).toEqual(["v/start", "v/other", {}]);
    const again = s.changes.change("tutor", to("v/good"));
    (await s.put(3)).answer();
    await again;
    expect(s.model("tutor")).toBe("v/good");
  });

  test("a press with nothing left to change sends nothing, and the row is drawn", async () => {
    const s = setUp();
    await s.changes.change("tutor", () => null);
    expect([s.asked.length, s.shown.at(-1)]).toEqual([0, "draw tutor"]);
  });
});
