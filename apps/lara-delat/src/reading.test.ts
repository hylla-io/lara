import { expect, test } from "bun:test";
import { CONVERT_SYSTEM, convertTask, DEVICE_LEAN_NOTE, deviceResult, LEAN_NOTE_START, READ_WORDS, type ReaderModel, type ReaderReply, readRegion } from "./reading.ts";

const reply = (json: unknown, model = "qwen/qwen3.8-27b"): ReaderReply => ({ text: JSON.stringify(json), json, usage: { inputTokens: 5, outputTokens: 5 }, model });
const empty = { text: "", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };

function scripted(replies: (ReaderReply | Error)[]): ReaderModel & { seen: unknown[] } {
  const seen: unknown[] = [];
  return {
    seen,
    async complete(request) {
      seen.push(request);
      const r = replies.shift();
      if (r === undefined) throw new Error("no more replies");
      if (r instanceof Error) throw r;
      return r;
    },
  };
}

test("one reading: the picture and the task go together, under the one system prompt; the model is named", async () => {
  const model = scripted([reply({ ...empty, kind: "latex", latex: "x^2" }, "Qwen: Qwen3.8 27B")]);
  const got = await readRegion({ model, want: "latex", base64: "AAAA" });
  expect(got).toEqual({ ok: true, reading: { result: { kind: "latex", latex: "x^2" }, statement: "" }, model: "Qwen: Qwen3.8 27B" });
  const req = model.seen[0] as { system: string; temperature: number; messages: { parts: unknown[] }[] };
  expect(req.system).toBe(CONVERT_SYSTEM);
  expect(req.temperature).toBe(0);
  expect(req.messages[0]!.parts).toEqual([{ type: "image", mediaType: "image/png", data: "AAAA" }, { type: "text", text: convertTask("latex") }]);
});

test("a malformed reply is sent back once with its problems; twice malformed, the plain words", async () => {
  const fixed = scripted([reply({ ...empty, kind: "text" }), reply({ ...empty, kind: "text", text: "hej" })]);
  expect(await readRegion({ model: fixed, want: "text", base64: "A" })).toMatchObject({ ok: true, reading: { result: { kind: "text", text: "hej" } } });
  const again = (fixed.seen[1] as { messages: { parts: { text?: string }[] }[] }).messages[2]!.parts[0]!.text ?? "";
  expect(again).toContain('"text" must hold the words read');
  const twice = scripted([reply({ ...empty, kind: "text" }), reply({ ...empty, kind: "text" })]);
  expect(await readRegion({ model: twice, want: "text", base64: "A" })).toEqual({ ok: false, error: READ_WORDS.shape });
});

test("a cap refusal and any other failure are plain words that quote nothing", async () => {
  const cap = Object.assign(new Error("today's token cap is used up"), { kind: "refused-by-limits" });
  expect(await readRegion({ model: scripted([cap]), want: "auto", base64: "A" })).toEqual({ ok: false, error: READ_WORDS.cap });
  expect(await readRegion({ model: scripted([new Error("secret words")]), want: "auto", base64: "A" })).toEqual({ ok: false, error: READ_WORDS.failed });
});

test("a Lean reading made away from the Mac stays not-run, with a note the Mac's check replaces", () => {
  const r = deviceResult({ result: { kind: "lean", latex: "1+1=2", note: "short", lean: { statement: "x", checked: "not-run" } }, statement: "theorem t : 1 + 1 = 2" });
  expect(r.lean).toEqual({ statement: "theorem t : 1 + 1 = 2", checked: "not-run" });
  expect(r.note).toBe("short " + DEVICE_LEAN_NOTE);
  expect(DEVICE_LEAN_NOTE.startsWith(LEAN_NOTE_START)).toBe(true);
  expect(deviceResult({ result: { kind: "text", text: "a" }, statement: "" })).toEqual({ kind: "text", text: "a" });
});
