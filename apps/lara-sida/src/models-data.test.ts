import { describe, expect, test } from "bun:test";
import {
  base64url, CHANGE_IN, choiceOf, deviceModelsHeaders, deviceModelsPath, fallbacksChoice, isTypedModelId, type JobView, modelChoice, modelName, moveProvider, parseModels, priceWords, providersChoice, readLocal, routeChoice, savedWords, spendWords,
  summaryWords, toggleProvider, withLocal, modelsFailedWords, awayModelWords, priceShort,
} from "./models-data.ts";

const READ = {
  job: "read",
  title: "Reading your handwriting",
  routes: [
    { route: "openrouter", words: "On your Mac, through OpenRouter", options: [{ model: "qwen/qwen3.8-27b", price: { kind: "unknown", words: "Price not known" } }, { model: "vendor/b", price: { kind: "unknown", words: "Price not known" } }], other: true },
    { route: "claude-code", words: "On your Mac, through Claude Code", options: [{ model: "haiku", price: { kind: "subscription", words: "On your Claude subscription" } }], other: false, sends: "Your writing goes as a picture to Anthropic, through Claude Code on your Mac." },
  ],
  route: "openrouter",
  where: "On your Mac, through OpenRouter",
  model: "qwen/qwen3.8-27b",
  price: { kind: "unknown", words: "Price not known" },
  sends: "Your writing goes as a picture to Wafer, Sail Research or Together, through OpenRouter.",
  fallbacks: [],
  providers: ["wafer", "together"],
  allowedProviders: ["wafer", "sail-research", "together"],
  spend: { today: { usd: 0.0002, calls: 1, unknownCalls: 0, subscriptionCalls: 0 }, month: { usd: 0.0123, calls: 40, unknownCalls: 2, subscriptionCalls: 0 } },
  spendKind: "reported",
  saved: false,
  applies: "now",
  editable: true,
};

const read = (): JobView => parseModels({ v: 1, jobs: [READ] })[0]!;

describe("the models view as the page reads it", () => {
  test("a job reads; what does not read is dropped or takes a safe default", () => {
    const j = read();
    expect([j.job, j.model, j.providers, j.routes.length, j.price.kind, j.saved]).toEqual(["read", "qwen/qwen3.8-27b", ["wafer", "together"], 2, "unknown", false]);
    expect(parseModels({ jobs: [{ job: "x" }, 3, null] })).toEqual([]);
    expect(parseModels("nope")).toEqual([]);
    const odd = parseModels({ jobs: [{ ...READ, price: { kind: "made-up", words: 5 }, spendKind: "x", applies: "later" }] })[0]!;
    expect([odd.price, odd.spendKind, odd.applies]).toEqual([{ kind: "unknown", words: "Price not known", checked: null, unverified: false }, "reported", "now"]);
  });

  test("a row chosen in Speech links there; any other place named is not read", () => {
    expect(read().changeIn).toBeNull();
    const listen = parseModels({ jobs: [{ ...READ, job: "listen", editable: false, routes: [], changeIn: "speech" }] })[0]!;
    expect([listen.changeIn, listen.editable]).toEqual(["speech", false]);
    expect(CHANGE_IN.speech).toEqual({ href: "#speech-sect", words: "Change in Speech" });
    expect(parseModels({ jobs: [{ ...READ, changeIn: "elsewhere" }] })[0]!.changeIn).toBeNull();
  });

  test("words: the summary, the price with its day, and spend today and this month", () => {
    const j = read();
    // At rest: the model and its price once; where it runs waits under Details.
    expect(summaryWords(j)).toBe("Qwen 3.8 27B · price not known");
    expect(summaryWords({ ...j, route: "same-as-tutor" })).toBe("Qwen 3.8 27B · same as the tutor");
    expect(spendWords(j)).toBe("Spent this month: $0.01, and 2 not reported");
    expect(spendWords({ spend: { today: { usd: null, calls: 0, unknownCalls: 0, subscriptionCalls: 0 }, month: { usd: 0.4, calls: 3, unknownCalls: 0, subscriptionCalls: 3 } } })).toBe("Spent this month: $0.40 at list price, on your Claude plan");
    expect(spendWords({ spend: { today: { usd: 0.1, calls: 2, unknownCalls: 0, subscriptionCalls: 1 }, month: { usd: 0.1, calls: 2, unknownCalls: 0, subscriptionCalls: 1 } } })).toBe("Spent this month: $0.10, partly at list price on your Claude plan");
    expect(spendWords({ spend: { today: { usd: 0.0002, calls: 1, unknownCalls: 0, subscriptionCalls: 0 }, month: { usd: 0.0002, calls: 1, unknownCalls: 0, subscriptionCalls: 0 } } })).toBe("Spent this month: under a cent");
    // Nothing spent: no line at all, never "nothing yet".
    expect(spendWords({ spend: { today: { usd: 0, calls: 0, unknownCalls: 0, subscriptionCalls: 0 }, month: { usd: 0, calls: 0, unknownCalls: 0, subscriptionCalls: 0 } } })).toBeNull();
    expect(spendWords({ spend: null })).toBeNull();
    expect(priceShort({ kind: "list", words: "$0.0045 a minute", checked: "2026-12-20", unverified: false })).toBe("under a cent a minute");
    expect(priceShort({ kind: "subscription", words: "On your Claude subscription", checked: null, unverified: false })).toBe("on your Claude plan");
    expect(priceShort({ kind: "unknown", words: "Price not known", checked: null, unverified: false })).toBe("price not known");
    expect(priceWords({ kind: "list", words: "$0.0045 a minute", checked: "2026-12-20", unverified: false })).toBe("$0.0045 a minute · checked 2026-12-20");
    expect(priceWords({ kind: "list", words: "$4 per million characters", checked: "2026-12-18", unverified: true })).toBe("$4 per million characters · reported 2026-12-18, unverified");
    expect(priceWords({ kind: "unknown", words: "Price not known", checked: null, unverified: false })).toBe("Price not known");
    expect([modelName("haiku"), modelName("apple-dictation", "Apple dictation"), modelName("google/gemini-embedding-2")]).toEqual(["Haiku", "Apple dictation", "Gemini Embedding 2"]);
  });

  test("a change is the whole choice, so the server sees the route with the model", () => {
    const j = read();
    expect(choiceOf(j)).toEqual({ route: "openrouter", model: "qwen/qwen3.8-27b", fallbacks: [], providers: ["wafer", "together"] });
    expect(modelChoice(j, "vendor/b")).toEqual({ route: "openrouter", model: "vendor/b", fallbacks: [], providers: ["wafer", "together"] });
    expect(routeChoice(j, "claude-code")).toEqual({ route: "claude-code", model: "haiku" });
    expect(routeChoice(j, "openrouter")).toEqual({ route: "openrouter", model: "qwen/qwen3.8-27b", providers: ["wafer", "sail-research", "together"] });
    expect(providersChoice(j, ["together"]).providers).toEqual(["together"]);
    expect(fallbacksChoice(j, ["vendor/b"]).fallbacks).toEqual(["vendor/b"]);
  });

  test("the provider order moves within the allowed list and is never empty", () => {
    expect(moveProvider(["a", "b", "c"], "b", -1)).toEqual(["b", "a", "c"]);
    expect(moveProvider(["a", "b", "c"], "c", 1)).toEqual(["a", "b", "c"]);
    expect(toggleProvider(["wafer"], ["wafer", "together"], "wafer")).toEqual(["wafer"]);
    expect(toggleProvider(["wafer"], ["wafer", "together"], "together")).toEqual(["wafer", "together"]);
    expect(toggleProvider(["wafer"], ["wafer", "together"], "deepinfra")).toEqual(["wafer"]);
  });

  test.each([
    ["qwen/qwen3.8-27b", true],
    ["vendor/model:free", true],
    ["noslash", false],
    ["a b/c", false],
    ["x/" + "y".repeat(200), false],
  ])("isTypedModelId(%p) is %p", (v, want) => expect(isTypedModelId(v)).toBe(want));

  test("after a save, a change used at the next start says so", () => {
    expect(savedWords(read())).toBe("Saved for all your devices.");
    expect(savedWords({ ...read(), applies: "next-start" })).toBe("Saved for all your devices. Lära on your Mac uses it from its next start.");
  });
});

describe("choices kept on this device only", () => {
  test("they read back, and what does not read is dropped", () => {
    expect(readLocal(JSON.stringify({ read: { route: "claude-code", model: "haiku" }, tutor: 4 }))).toEqual({ read: { route: "claude-code", model: "haiku" } });
    expect(readLocal("not json")).toEqual({});
    expect(readLocal(null)).toEqual({});
  });

  test("this device's choices go with its requests to the Mac's /api/, never search by meaning's, never to /api/models", () => {
    const raw = JSON.stringify({ read: { route: "claude-code", model: "haiku" }, meaning: { route: "openrouter", model: "x/y" } });
    expect(deviceModelsHeaders("/api/canvas/region/a/convert", () => raw)).toEqual({ "x-lara-models": JSON.stringify({ read: { route: "claude-code", model: "haiku" } }) });
    expect(deviceModelsHeaders("/api/models", () => raw)).toBeNull();
    expect(deviceModelsHeaders("/settings.html", () => raw)).toBeNull();
    expect(deviceModelsHeaders("/api/read", () => null)).toBeNull();
    expect(deviceModelsHeaders("/api/read", () => JSON.stringify({ meaning: { model: "x/y" } }))).toBeNull();
    expect(
      deviceModelsHeaders("/api/read", () => {
        throw new Error("storage refused");
      }),
    ).toBeNull();
  });

  test("inside ro the same choices go as the lara-models query field, as base64url, checked as the header is", () => {
    const raw = JSON.stringify({ read: { route: "claude-code", model: "haiku" }, meaning: { route: "openrouter", model: "x/y" } });
    const mine = JSON.stringify({ read: { route: "claude-code", model: "haiku" } });
    const field = Buffer.from(mine, "utf8").toString("base64url");
    expect(base64url(mine)).toBe(field);
    expect(base64url("Lära ✓")).toBe(Buffer.from("Lära ✓", "utf8").toString("base64url"));
    expect(deviceModelsPath("/api/canvas/region/a/convert", () => raw)).toBe("/api/canvas/region/a/convert?lara-models=" + field);
    expect(deviceModelsPath("/api/strokes?page=p1", () => raw)).toBe("/api/strokes?page=p1&lara-models=" + field);
    // Plain URL characters only, as ro's request asks of a path.
    expect(/^[A-Za-z0-9\-._~!$&'()*+,;=:@/?%]+$/.test(deviceModelsPath("/api/read", () => raw))).toBe(true);
    expect(deviceModelsPath("/api/models", () => raw)).toBe("/api/models");
    expect(deviceModelsPath("/api/read", () => null)).toBe("/api/read");
    // Longer than ro takes (2048): the path goes as it is, and the shared choices are used.
    const long = JSON.stringify({ read: { route: "openrouter", model: "v/" + "m".repeat(190), fallbacks: ["v/" + "a".repeat(190), "v/" + "b".repeat(190), "v/" + "c".repeat(190), "v/" + "d".repeat(190)], providers: ["together"] }, tutor: { route: "openrouter", model: "v/" + "t".repeat(190) }, explainer: { route: "openrouter", model: "v/" + "x".repeat(190) }, agent: { route: "openrouter", model: "v/" + "g".repeat(190) } });
    expect(deviceModelsPath("/api/read", () => long)).toBe("/api/read");
  });

  test("this device's choice is shown over the shared one, with the price the server offered for it", () => {
    const j = withLocal(read(), { route: "claude-code", model: "haiku" });
    expect([j.route, j.model, j.where, j.price.words, j.providers]).toEqual(["claude-code", "haiku", "On your Mac, through Claude Code", "On your Claude subscription", null]);
    // What is sent where follows this device's choice, never the shared one's.
    expect(j.sends).toBe("Your writing goes as a picture to Anthropic, through Claude Code on your Mac.");
    expect(withLocal(read(), undefined)).toEqual(read());
  });
});

describe("straight to Anthropic or OpenAI", () => {
  const anthropic = {
    route: "anthropic",
    words: "On your Mac, straight to Anthropic",
    options: [
      { model: "claude-opus-5-6", name: "Claude Opus 5.6", price: { kind: "list", words: "$4 in, $20 out per million tokens", checked: "2026-12-20" } },
      { model: "claude-haiku-5-5", name: "Claude Haiku 5.5", price: { kind: "list", words: "$0.1 in, $0.5 out per million tokens", checked: "2026-12-20" }, think: true },
    ],
    other: false,
    sends: "Your writing goes as a picture to Anthropic.",
  };
  const onHaiku = (): JobView =>
    parseModels({ jobs: [{ ...READ, routes: [...READ.routes, anthropic], route: "anthropic", where: anthropic.words, model: "claude-haiku-5-5", name: "Claude Haiku 5.5", price: anthropic.options[1]!.price, sends: anthropic.sends, providers: undefined, fallbacks: undefined, think: { on: false, words: null } }] })[0]!;

  test("the row reads with its name, list price and sends-line; a change keeps Let it think and sends no provider list", () => {
    const j = onHaiku();
    expect(summaryWords(j)).toBe("Claude Haiku 5.5 · $0.1 in, $0.5 out per million tokens");
    expect(priceWords(j.price)).toBe("$0.1 in, $0.5 out per million tokens · checked 2026-12-20");
    expect(j.routes[2]!.options.map((o) => [o.model, o.think])).toEqual([["claude-opus-5-6", false], ["claude-haiku-5-5", true]]);
    expect(choiceOf(j)).toEqual({ route: "anthropic", model: "claude-haiku-5-5", think: false });
    expect(routeChoice(onHaiku(), "anthropic")).toEqual({ route: "anthropic", model: "claude-opus-5-6" });
  });

  test("this device's choice of a direct model shows Let it think only where that model has a switch", () => {
    const shared = read();
    const withRoute = { ...shared, routes: [...shared.routes, parseModels({ jobs: [{ ...READ, routes: [anthropic] }] })[0]!.routes[0]!] };
    expect(withLocal(withRoute, { route: "anthropic", model: "claude-opus-5-6" }).think).toBeNull();
    expect(withLocal(withRoute, { route: "anthropic", model: "claude-haiku-5-5", think: true }).think).toEqual({ on: true, words: "Thinking is on: slower, and its thinking is paid as output tokens." });
    expect(withLocal(withRoute, { route: "anthropic", model: "claude-haiku-5-5" })).toMatchObject({ name: "Claude Haiku 5.5", where: "On your Mac, straight to Anthropic", sends: "Your writing goes as a picture to Anthropic.", providers: null });
  });
});

describe("Models with no rows from the Mac, and this device's own models", () => {
  test("the Mac off inside ro is no fault: the line says so and leads to this device's models; a bad answer is still said", () => {
    expect(modelsFailedWords(true)).toBe("The Mac is off. These are the models this device uses.");
    expect(modelsFailedWords(false)).toBe("Lära on your Mac did not say which models it uses. Reload to try again.");
  });

  test("each of this device's models is named by its job out of a row, and never twice the same", () => {
    expect([awayModelWords("read", false), awayModelWords("tutor", false)]).toEqual(["Reading", "Tutor and explainers"]);
    // In its job's row the row names the job.
    expect(awayModelWords("read", true)).toBe("On this device when the Mac is off");
    expect(awayModelWords("tutor", true)).toBe(awayModelWords("read", true));
  });
});
