import { describe, expect, test } from "bun:test";
import { digest } from "./digest.ts";
import { extractJson, fromToolCalls, MAX_PROBLEMS_SENT, nextStep, parse, repairMessage, responseFormat, systemPrompt, toolDefinitions, userMessage } from "./model.ts";
import { page } from "./test-fixture.ts";
import { contextOf } from "./validate.ts";

const GOOD = '{"actions":[{"do":"say","text":"Done: $x^2$."}]}';

describe("reading a reply", () => {
  const cases: [string, string][] = [
    ["bare", GOOD],
    ["in a json fence", "Here you are:\n```json\n" + GOOD + "\n```\nThanks"],
    ["in a plain fence", "```\n" + GOOD + "\n```"],
    ["with words around", "Sure. " + GOOD + " Hope that helps {not json}"],
    ["with braces and quotes inside strings", '{"actions":[{"do":"say","text":"a } brace and a \\" quote {"}]}'],
  ];
  for (const [name, reply] of cases) {
    test("reads a reply " + name, () => {
      const r = parse(reply);
      expect(r.ok).toBe(true);
    });
  }

  test("extractJson keeps nested objects whole", () => {
    expect(extractJson('x {"a":{"b":[1,{"c":2}]}} y')).toBe('{"a":{"b":[1,{"c":2}]}}');
    expect(extractJson("no json")).toBeNull();
    expect(extractJson('{"open": ')).toBeNull();
  });

  test("no JSON, bad JSON and a wrong action each give a repair message naming the problem", () => {
    const none = parse("I moved it for you.");
    expect(none.ok).toBe(false);
    expect(none.repair).toContain("holds no JSON object");
    const broken = parse('{"actions": [}');
    expect(broken.ok).toBe(false);
    expect(broken.repair).toContain("not valid JSON");
    const wrong = parse('{"actions":[{"do":"move","items":["section:r1"],"dx":"left","dy":0}]}');
    expect(wrong.ok).toBe(false);
    expect(wrong.repair).toContain("- actions[0].dx: must be a number");
    expect(wrong.repair).toContain('Send the whole reply again, corrected, as one JSON object {"actions": [...]}');
  });

  test("the page's bounds are checked when a context is given", () => {
    const r = parse('{"actions":[{"do":"addText","rect":{"x":99999,"y":0,"w":10,"h":10},"text":"x"}]}', contextOf(page()));
    expect(r.ok).toBe(false);
    expect(r.repair).toContain("off the page");
  });

  test("a long list of problems is cut, and says how many more", () => {
    const problems = Array.from({ length: 30 }, (_, i) => ({ path: "actions[" + i + "]", reason: "bad" }));
    const text = repairMessage(problems);
    expect(text.split("\n").filter((l) => l.startsWith("- actions")).length).toBe(MAX_PROBLEMS_SENT);
    expect(text).toContain("and 10 more");
  });

  test("one round of repair, then give up", () => {
    const bad = parse("nothing");
    expect(nextStep(bad, 0)).toBe("repair");
    expect(nextStep(bad, 1)).toBe("give-up");
    expect(nextStep(parse(GOOD), 1)).toBe("use");
  });
});

describe("tool calls", () => {
  test("calls read into a reply, arguments as text or object", () => {
    const r = fromToolCalls([
      { name: "move", arguments: '{"items":["section:r1"],"dx":5,"dy":0}' },
      { name: "say", arguments: { text: "Moved." } },
    ]);
    expect(r.ok && r.reply.actions).toEqual([{ do: "move", items: ["section:r1"], dx: 5, dy: 0 }, { do: "say", text: "Moved." }]);
  });
  test("an unknown tool, arguments that are not JSON, and wrong arguments are refused with paths", () => {
    const unknown = fromToolCalls([{ name: "erase", arguments: "{}" }]);
    expect(!unknown.ok && unknown.problems[0]!.reason).toContain("not a tool here");
    const notJson = fromToolCalls([{ name: "say", arguments: "{text:" }]);
    expect(!notJson.ok && notJson.problems[0]).toEqual({ path: "actions[0]", reason: "its arguments are not JSON" });
    const wrong = fromToolCalls([{ name: "say", arguments: { text: 5 } }]);
    expect(!wrong.ok && wrong.problems[0]!.path).toBe("actions[0].text");
  });
  test("tool definitions are strict functions with a description", () => {
    for (const t of toolDefinitions()) {
      expect(t.type).toBe("function");
      expect(t.function.strict).toBe(true);
      expect(t.function.description.length).toBeGreaterThan(10);
      expect((t.function.parameters as { properties: object }).properties).not.toHaveProperty("do");
    }
  });
  test("response_format names the schema and is strict", () => {
    const f = responseFormat();
    expect(f.type).toBe("json_schema");
    expect(f.json_schema.name).toBe("ordna_turn");
    expect(f.json_schema.strict).toBe(true);
  });
});

describe("prompts", () => {
  test("the system prompt says the agent arranges and does not do the learner's mathematics unless asked", () => {
    const p = systemPrompt();
    expect(p).toContain("do not do the learner's mathematics");
    expect(p).toContain("unless they ask");
    expect(p).toContain("one step the learner can undo");
    for (const name of ["move", "tidy", "editText", "convert", "say", "ask"]) expect(p).toContain(name + " (");
    expect(p).toContain('{"actions": [...]}');
    expect(systemPrompt({ form: "tools", language: "Swedish" })).toContain("calling the tools");
    expect(systemPrompt({ language: "Swedish" })).toContain("in Swedish");
  });

  test("the user message holds the page, the history newest kept, the request, and the picture as an image", () => {
    const d = digest(page({ title: "Kraft" }), { picture: { mediaType: "image/png", data: "AAAA", rect: { x: 0, y: 0, w: 10, h: 10 } } });
    const history = Array.from({ length: 50 }, (_, i) => ({ request: "request " + i + " " + "x".repeat(100), say: ["ok " + i], did: "move" }));
    const m = userMessage(d, "Make the arrows straight", history);
    expect(m.role).toBe("user");
    const text = m.content[0]!.type === "text" ? m.content[0]!.text : "";
    expect(text).toContain('"title":"Kraft"');
    expect(text).toContain("request 49");
    expect(text).not.toContain("request 0 ");
    expect(text.endsWith("Make the arrows straight")).toBe(true);
    expect(m.content[1]).toEqual({ type: "image", mediaType: "image/png", data: "AAAA" });
    expect(text).not.toContain("AAAA");
  });

  test("an undone turn is marked in the history", () => {
    const m = userMessage(digest(page()), "again", [{ request: "tidy", undone: true }]);
    expect(m.content[0]!.type === "text" && m.content[0]!.text).toContain("(they undid it)");
  });
});
