import { expect, test } from "bun:test";
import { ALLOWED_OPENROUTER_PROVIDERS, FIXER_MODELS, SPEECH_CHAT_PROVIDERS, SPEECH_LISTEN_PROVIDERS } from "lara-delat";
import { ALLOWED_PROVIDERS, isAllowedProvider } from "uttag/core";
import { READ_PROVIDERS } from "./device-settings.ts";

// One provider rule. uttag's allowed-providers.ts is the list; lara-delat (which does not depend on uttag) keeps
// its own copy for speech, and this test holds the two equal, so a change to one that misses the other fails here.
test("lara-delat's speech lists are uttag's allowed list", () => {
  expect([...ALLOWED_OPENROUTER_PROVIDERS]).toEqual([...ALLOWED_PROVIDERS.chat, ...ALLOWED_PROVIDERS.embed]);
  expect([...SPEECH_CHAT_PROVIDERS]).toEqual([...ALLOWED_PROVIDERS.chat]);
  for (const p of SPEECH_LISTEN_PROVIDERS) expect(isAllowedProvider(p, "chat")).toBe(true);
  for (const m of FIXER_MODELS) for (const p of m.providers) expect(isAllowedProvider(p, "chat")).toBe(true);
});

test("the device's reader and agent use uttag's list, in its order", () => {
  expect(READ_PROVIDERS).toEqual(ALLOWED_PROVIDERS.chat);
});
