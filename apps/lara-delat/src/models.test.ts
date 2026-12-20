import { describe, expect, test } from "bun:test";
import { ContractError } from "./entry.ts";
import { applyModelsPatch, readModelChoices, readModelsPatch } from "./models.ts";

const refuses = (v: unknown): string => {
  try {
    readModelsPatch(v, "models");
  } catch (e) {
    expect(e).toBeInstanceOf(ContractError);
    return (e as Error).message;
  }
  throw new Error("not refused: " + JSON.stringify(v));
};

describe("model choices", () => {
  test("a patch reads job by job, with null to forget", () => {
    expect(readModelsPatch({ read: { route: "openrouter", model: "qwen/qwen3.8-27b", fallbacks: ["vendor/b"], providers: ["wafer", "together"] }, tutor: null }, "models")).toEqual({
      read: { route: "openrouter", model: "qwen/qwen3.8-27b", fallbacks: ["vendor/b"], providers: ["wafer", "together"] },
      tutor: null,
    });
    expect(readModelsPatch({ explainer: { route: "same-as-tutor" } }, "models")).toEqual({ explainer: { route: "same-as-tutor" } });
    expect(readModelsPatch({ listen: { model: "whisper-large-v3@openrouter" } }, "models")).toEqual({ listen: { model: "whisper-large-v3@openrouter" } });
  });

  test.each([
    [{}, "models changes nothing; name a job: read, tutor, explainer, meaning, listen, fix, agent"],
    [{ voice: { model: "x" } }, "models has an unknown key voice"],
    [{ read: {} }, "models.read changes nothing"],
    [{ read: { route: "deepinfra" } }, "models.read.route must be one of openrouter, claude-code, openai, anthropic, same-as-tutor"],
    [{ read: { model: "" } }, "models.read.model must be a model id of 1 to 200 characters"],
    [{ read: { model: "a b" } }, "models.read.model must be a model id of 1 to 200 characters"],
    [{ read: { model: "x".repeat(201) } }, "models.read.model must be a model id of 1 to 200 characters"],
    [{ tutor: { fallbacks: ["a/b"] } }, "models.tutor has an unknown key fallbacks"],
    [{ read: { fallbacks: ["a/b", "a/b"] } }, "models.read.fallbacks names a/b twice"],
    [{ read: { fallbacks: ["a/1", "a/2", "a/3", "a/4", "a/5"] } }, "models.read.fallbacks must be a list of at most 4"],
    [{ read: { providers: ["Wafer"] } }, "models.read.providers holds something that is not a provider slug"],
    [{ read: { providers: "wafer" } }, "models.read.providers must be a list of at most 8"],
    [{ read: { key: "sk-123" } }, "models.read has an unknown key key"],
    [[], "models must be an object"],
  ])("%p is refused", (v, why) => expect(refuses(v)).toBe(why));

  test("applying replaces a job whole and forgets on null", () => {
    const before = { read: { model: "a/b", providers: ["wafer"] }, tutor: { route: "claude-code" as const, model: "opus" } };
    expect(applyModelsPatch(before, { read: { model: "c/d" }, tutor: null })).toEqual({ read: { model: "c/d" } });
    expect(before.tutor.model).toBe("opus");
  });

  test("kept choices drop what does not read and keep the rest", () => {
    expect(readModelChoices({ read: { model: "a/b" }, tutor: { model: "bad id" }, voice: { model: "x" } })).toEqual({ read: { model: "a/b" } });
    expect(readModelChoices(null)).toEqual({});
    expect(readModelChoices([1])).toEqual({});
  });
});
