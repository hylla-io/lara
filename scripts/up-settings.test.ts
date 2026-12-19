import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { addresses, buildCommands, childEnv, DEFAULT_SETTINGS, featuresOff, parseSettings, secretFields, SettingsError, tailscaleLines } from "./up-settings.ts";

const ROOT = "/repo";
const where = { bun: "/bin/bun", root: ROOT };
const refused = (text: string): string => {
  try {
    parseSettings(text);
  } catch (e) {
    expect(e).toBeInstanceOf(SettingsError);
    return (e as Error).message;
  }
  throw new Error("not refused: " + text);
};

test("the example file reads, and holds no secret", () => {
  const text = readFileSync(join(import.meta.dir, "..", "lara.example.json"), "utf8");
  const s = parseSettings(text);
  expect(s.host).toBe("your-mac.your-tailnet.ts.net");
  expect(s.behindHttps).toBe(true);
  expect(s.reader).toEqual({ kind: "openrouter", model: "qwen/qwen3.8-27b", providers: ["wafer", "sail-research", "together"], usdPerDay: 1 });
  expect(s.tutor).toBe("claude-code:opus");
  expect(secretFields(JSON.parse(text))).toEqual([]);
});

test("an empty object keeps every default: this Mac only, no model chosen", () => {
  expect(parseSettings("{}")).toEqual(DEFAULT_SETTINGS);
  expect(DEFAULT_SETTINGS.host).toBeNull();
  expect(DEFAULT_SETTINGS.reader.model).toBeNull();
});

test("a field that looks like a secret is refused by name, and its value is never repeated", () => {
  for (const name of ["apiKey", "api_key", "OPENROUTER_API_KEY", "key", "token", "authToken", "secret", "password", "credentials"]) {
    const message = refused(JSON.stringify({ [name]: "s3cr3t-value" }));
    expect(message).toContain(name);
    expect(message).toContain("Keys never go in this file");
    expect(message).not.toContain("s3cr3t-value");
  }
  // Nested, and a key-shaped value under an innocent name.
  expect(refused(JSON.stringify({ reader: { kind: "openrouter", apiKey: "x" } }))).toContain("reader.apiKey");
  const shaped = refused(JSON.stringify({ reader: { model: "sk-or-v1-abcdef" } }));
  expect(shaped).toContain("reader.model");
  expect(shaped).not.toContain("sk-or-v1-abcdef");
  expect(secretFields({ host: "a.b", reader: { providers: ["together"] } })).toEqual([]);
});

test("mistakes are refused with one plain line", () => {
  expect(refused("not json")).toContain("not valid JSON");
  expect(refused("[]")).toContain("must be an object");
  expect(refused('{"colour":"red"}')).toContain('"colour" that is not known');
  expect(refused('{"host":"https://x.ts.net"}')).toContain("host must be");
  expect(refused('{"behindHttps":true}')).toContain("needs a host");
  expect(refused('{"server":{"port":70000}}')).toContain("server.port");
  expect(refused('{"server":{"port":8790},"voices":{"port":8790}}')).toContain("must differ");
  expect(refused('{"voices":{"usdPerDay":101}}')).toContain("voices.usdPerDay");
  expect(refused('{"reader":{"usdPerDay":-1}}')).toContain("reader.usdPerDay");
  expect(refused('{"reader":{"kind":"gpt"}}')).toContain("reader.kind");
  expect(refused('{"reader":{"kind":"claude-code","providers":["together"]}}')).toContain("leave them out");
  expect(refused('{"tutor":"gpt"}')).toContain("tutor must be");
  expect(refused('{"tutor":"openrouter:vendor/model"}')).toContain("tutorProviders");
  expect(refused('{"math":"yes"}')).toContain("math must be true or false");
});

test("a host turns on the proxy's https unless behindHttps says no", () => {
  expect(parseSettings('{"host":"a.example.ts.net"}').behindHttps).toBe(true);
  expect(parseSettings('{"host":"a.example.ts.net","behindHttps":false}').behindHttps).toBe(false);
});

test("the command lines: the owner's two long commands, from the example", () => {
  const s = parseSettings(readFileSync(join(import.meta.dir, "..", "lara.example.json"), "utf8"));
  const c = buildCommands(s, where);
  expect(c.server).toEqual([
    "/bin/bun", "/repo/apps/lara-server/src/index.ts", "up",
    "--port", "8790", "--allow-host", "your-mac.your-tailnet.ts.net", "--behind-https",
    "--reader", "openrouter", "--read-model", "qwen/qwen3.8-27b",
    "--provider", "wafer", "--provider", "sail-research", "--provider", "together",
    "--max-usd-per-day", "1", "--data", "/repo/data",
  ]);
  expect(c.voices).toEqual([
    "/bin/bun", "/repo/apps/lara-rost/src/serve.ts",
    "--port", "8791", "--allow-host", "your-mac.your-tailnet.ts.net", "--behind-https", "--cap", "1", "--data", "/repo/data/rost",
  ]);
});

test("the command lines with defaults: loopback only, no model, math on; an absolute data folder is kept", () => {
  const c = buildCommands(DEFAULT_SETTINGS, where);
  expect(c.server).toEqual(["/bin/bun", "/repo/apps/lara-server/src/index.ts", "up", "--port", "8790", "--reader", "openrouter", "--max-usd-per-day", "1", "--data", "/repo/data"]);
  expect(c.voices).toEqual(["/bin/bun", "/repo/apps/lara-rost/src/serve.ts", "--port", "8791", "--cap", "1", "--data", "/repo/data/rost"]);
  const other = buildCommands({ ...DEFAULT_SETTINGS, dataDir: "/tmp/x", math: false, reader: { kind: "claude-code", model: null, providers: [], usdPerDay: 0.25 } }, where);
  expect(other.server).toEqual(["/bin/bun", "/repo/apps/lara-server/src/index.ts", "up", "--port", "8790", "--reader", "claude-code", "--max-usd-per-day", "0.25", "--data", "/tmp/x", "--no-math"]);
  expect(other.voices.slice(-2)).toEqual(["--data", "/tmp/x/rost"]);
});

test("no secret is ever on a command line, whatever the environment holds", () => {
  const c = buildCommands(parseSettings(readFileSync(join(import.meta.dir, "..", "lara.example.json"), "utf8")), where);
  for (const arg of [...c.server, ...c.voices]) expect(arg.toLowerCase()).not.toMatch(/key|token|secret/);
});

test("the servers inherit the shell's environment; the file's tutor is added", () => {
  const shell = { PATH: "/bin", OPENROUTER_API_KEY: "k", LARA_TUTOR: "openrouter:x/y", NOTHING: undefined };
  expect(childEnv(DEFAULT_SETTINGS, shell)).toEqual({ PATH: "/bin", OPENROUTER_API_KEY: "k", LARA_TUTOR: "openrouter:x/y" });
  const s = parseSettings('{"tutor":"openrouter:vendor/model","tutorProviders":["together","wafer"]}');
  expect(childEnv(s, shell)).toEqual({ PATH: "/bin", OPENROUTER_API_KEY: "k", LARA_TUTOR: "openrouter:vendor/model", LARA_TUTOR_PROVIDERS: "together,wafer" });
});

test("what is off names only the missing variables", () => {
  const s = parseSettings('{"reader":{"model":"vendor/model"},"tutor":"openrouter:vendor/model","tutorProviders":["together"],"math":false}');
  expect(featuresOff(s, {})).toEqual([
    "Reading handwriting is off: OPENROUTER_API_KEY is not set.",
    "The tutor is off: OPENROUTER_API_KEY is not set.",
    "Paid voices are off: OPENAI_API_KEY and OPENROUTER_API_KEY are not set. The Mac's own voices work.",
    "Math checks are off: math is false in lara.local.json.",
  ]);
  const env = { OPENROUTER_API_KEY: "secret-value-1", OPENAI_API_KEY: "secret-value-2" };
  expect(featuresOff(s, env)).toEqual(["Math checks are off: math is false in lara.local.json."]);
  expect(featuresOff(DEFAULT_SETTINGS, { OPENROUTER_API_KEY: "secret-value-1" })).toEqual([
    "Reading handwriting is off: no reader.model in lara.local.json.",
    "The tutor is off: no tutor in lara.local.json and LARA_TUTOR is not set.",
    "Some paid voices are off: OPENAI_API_KEY is not set.",
  ]);
  // The shell's own LARA_TUTOR counts; the claude program's reader needs no key.
  const cc = parseSettings('{"reader":{"kind":"claude-code"}}');
  expect(featuresOff(cc, { LARA_TUTOR: "claude-code:opus", OPENAI_API_KEY: "v", OPENROUTER_API_KEY: "v" })).toEqual([]);
  for (const line of featuresOff(s, env)) expect(line).not.toContain("secret-value");
});

test("addresses and the tailscale serve lines", () => {
  expect(addresses(DEFAULT_SETTINGS)).toEqual({ notebook: ["http://127.0.0.1:8790/"], voices: ["http://127.0.0.1:8791/"] });
  const s = parseSettings('{"host":"a.example.ts.net"}');
  expect(addresses(s)).toEqual({
    notebook: ["http://127.0.0.1:8790/", "https://a.example.ts.net:8790/"],
    voices: ["http://127.0.0.1:8791/", "https://a.example.ts.net:8791/"],
  });
  expect(tailscaleLines(s)).toEqual(["tailscale serve --bg --https=8790 http://127.0.0.1:8790", "tailscale serve --bg --https=8791 http://127.0.0.1:8791"]);
});
