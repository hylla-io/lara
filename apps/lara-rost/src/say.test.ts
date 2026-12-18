import { expect, test } from "bun:test";
import { createSaySpeaker, listMacVoices, parseSayVoices, SAY_BASE_WPM } from "./say.ts";
import { fakeMacRunner, SAY_LISTING } from "./testing/fakes.ts";

const probe = async () => 2.25;

test("parses names with spaces and brackets, locales and samples", () => {
  const voices = parseSayVoices(SAY_LISTING + "\nnot a voice line\nSamantha            en_US    # Hello again.\n");
  expect(voices.map((v) => v.name)).toEqual(["Albert", "Alva", "Allison (Enhanced)", "Eddy (English (UK))", "Samantha"]);
  expect(voices[3]).toEqual({ name: "Eddy (English (UK))", locale: "en_GB", sample: "Hello! My name is Eddy." });
});

test("lists voices by running say -v ?", async () => {
  const run = fakeMacRunner();
  expect((await listMacVoices(run)).length).toBe(5);
  expect(run.calls[0]?.argv).toEqual(["/usr/bin/say", "-v", "?"]);
});

test("the text goes through a 0600 file, never the command line, and comes back as AAC in m4a", async () => {
  const run = fakeMacRunner();
  const text = "A secret-free sentence; still kept off argv.";
  const clip = await createSaySpeaker({ run, probe }).speak({ text, voice: "Samantha", format: "m4a" });
  const sayCall = run.calls[0];
  expect(sayCall?.text).toBe(text);
  expect(sayCall?.mode).toBe(0o600);
  for (const call of run.calls) expect(call.argv.some((a) => a.includes(text))).toBe(false);
  expect(sayCall?.argv.slice(0, 3)).toEqual(["/usr/bin/say", "-v", "Samantha"]);
  expect(sayCall?.argv).not.toContain("-r");
  expect(run.calls[1]?.argv.slice(0, 5)).toEqual(["/usr/bin/afconvert", "-f", "m4af", "-d", "aac"]);
  expect(new TextDecoder().decode(clip.audio)).toBe("CONVERTED:AIFF:" + text);
  expect(clip.mediaType).toBe("audio/mp4");
  expect(clip.seconds).toBe(2.25);
});

test("speed sets the words-per-minute rate; wav is 16-bit PCM", async () => {
  const run = fakeMacRunner();
  const clip = await createSaySpeaker({ run, probe }).speak({ text: "Hi.", voice: "Daniel", format: "wav", speed: 1.25 });
  const argv = run.calls[0]?.argv ?? [];
  expect(argv[argv.indexOf("-r") + 1]).toBe(String(Math.round(SAY_BASE_WPM * 1.25)));
  expect(run.calls[1]?.argv.slice(0, 5)).toEqual(["/usr/bin/afconvert", "-f", "WAVE", "-d", "LEI16"]);
  expect(clip.mediaType).toBe("audio/wav");
});

test("refuses mp3, empty text, and reports a failing say", async () => {
  const speaker = createSaySpeaker({ run: fakeMacRunner(), probe });
  await expect(speaker.speak({ text: "x", voice: "A", format: "mp3" })).rejects.toThrow("cannot make mp3");
  await expect(speaker.speak({ text: "  ", voice: "A", format: "m4a" })).rejects.toThrow("nothing to say");
  const broken = createSaySpeaker({ run: fakeMacRunner({ fail: "say" }), probe });
  await expect(broken.speak({ text: "x", voice: "A", format: "m4a" })).rejects.toThrow("say failed (exit 1): it broke");
});
