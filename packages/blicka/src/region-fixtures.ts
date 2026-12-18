/**
 * Synthetic model replies for tests: what an open model of about 30 billion parameters sends
 * back, good and faulty, written by hand. None comes from a real model call.
 */

const F = "\x60\x60\x60";

/** Good replies, one per kind, in the fenced delivery. */
export const GOOD_REPLIES = {
  text: F + "json\n" + String.raw`{"kind": "text", "text": "Speed is distance over time\n$v = \\frac{d}{t}$", "latex": null, "graph": null, "doubts": [{"read": "d", "alternatives": ["a"]}], "note": null}` + "\n" + F,
  latex: F + "json\n" + String.raw`{"kind": "latex", "text": null, "latex": ["x^2 - 5x + 6 = 0", "(x-2)(x-3) = 0", "x = 2, x = 4"], "graph": null, "doubts": [], "note": null}` + "\n" + F,
  graph: F + "json\n" + String.raw`{"kind": "graph", "text": null, "latex": null, "graph": {"nodes": [{"id": "a", "label": "triangle"}, {"id": "b", "label": "$\\alpha + \\beta + \\gamma = 180^\\circ$"}], "edges": [{"from": "a", "to": "b", "label": "angles"}]}, "doubts": [], "note": null}` + "\n" + F,
  image: F + "json\n" + String.raw`{"kind": "image", "text": null, "latex": null, "graph": null, "doubts": [], "note": "A sketch of a ladder leaning on a wall."}` + "\n" + F,
} as const;

/** Replies that a rule can repair, with the value each must give. */
export interface RepairableReply {
  readonly name: string;
  readonly reply: string;
  readonly value: unknown;
}

const lx = (latex: string | readonly string[]) => ({ kind: "latex", latex });

/** Twenty realistic faulty replies the tolerant extractor must repair. */
export const REPAIRABLE_REPLIES: readonly RepairableReply[] = [
  {
    name: "prose before and after",
    reply: "Sure! Here is the transcription of the handwriting:\n" + String.raw`{"kind": "latex", "latex": ["x + 1 = 2"]}` + "\nLet me know if you need anything else.",
    value: lx(["x + 1 = 2"]),
  },
  {
    name: "a json code fence with prose around it",
    reply: "Here is the JSON:\n" + F + "json\n" + String.raw`{"kind": "latex", "latex": ["y = 3"]}` + "\n" + F + "\nI copied it exactly.",
    value: lx(["y = 3"]),
  },
  { name: "a fence without a language", reply: F + "\n" + String.raw`{"kind": "latex", "latex": ["a = b"]}` + "\n" + F, value: lx(["a = b"]) },
  { name: "a fence that never closes", reply: F + "json\n" + String.raw`{"kind": "latex", "latex": ["a = b"]}`, value: lx(["a = b"]) },
  { name: "trailing commas", reply: String.raw`{"kind": "latex", "latex": ["x = 1", "y = 2",], "doubts": [],}`, value: { ...lx(["x = 1", "y = 2"]), doubts: [] } },
  { name: "single quotes", reply: String.raw`{'kind': 'text', 'text': 'half of 8 is 4'}`, value: { kind: "text", text: "half of 8 is 4" } },
  { name: "\\frac with one backslash (read as a form feed)", reply: String.raw`{"kind": "latex", "latex": ["\frac{1}{2} + \frac{1}{3}"]}`, value: lx([String.raw`\frac{1}{2} + \frac{1}{3}`]) },
  { name: "\\alpha with one backslash (not a JSON escape)", reply: String.raw`{"kind": "latex", "latex": ["\alpha + \pi = \sqrt{2}"]}`, value: lx([String.raw`\alpha + \pi = \sqrt{2}`]) },
  { name: "\\theta and \\times with one backslash (read as a tab) beside \\frac", reply: String.raw`{"kind": "latex", "latex": ["2 \times \theta = \frac{1}{2}"]}`, value: lx([String.raw`2 \times \theta = \frac{1}{2}`]) },
  { name: "\\neq with one backslash in latex (read as a line break) beside \\frac", reply: String.raw`{"kind": "latex", "latex": ["x \neq \frac{1}{2}"]}`, value: lx([String.raw`x \neq \frac{1}{2}`]) },
  { name: "\\beta and \\right with one backslash", reply: String.raw`{"kind": "latex", "latex": ["\left( \beta \right)"]}`, value: lx([String.raw`\left( \beta \right)`]) },
  { name: "\\underline with one backslash (a broken \\u escape)", reply: String.raw`{"kind": "latex", "latex": ["\underline{x} = 2"]}`, value: lx([String.raw`\underline{x} = 2`]) },
  { name: "every command backslash doubled once too often", reply: String.raw`{"kind": "latex", "latex": ["\\\\frac{1}{2} + x = \\\\pi"]}`, value: lx([String.raw`\frac{1}{2} + x = \pi`]) },
  { name: "one command doubled too often among good ones", reply: String.raw`{"kind": "latex", "latex": ["\\frac{a}{b} \\\\cdot c"]}`, value: lx([String.raw`\frac{a}{b} \cdot c`]) },
  { name: "Python literals", reply: String.raw`{"kind": "latex", "latex": ["x = 1"], "graph": None, "note": None}`, value: { ...lx(["x = 1"]), graph: null, note: null } },
  { name: "a raw line break inside a string", reply: '{"kind": "text", "text": "first line\nsecond line"}', value: { kind: "text", text: "first line\nsecond line" } },
  {
    name: "text with a real line break escape and a one-backslash command inside $",
    reply: String.raw`{"kind": "text", "text": "Speed\nis $v = \frac{d}{t}$, and $a \neq \frac{1}{b}$"}`,
    value: { kind: "text", text: "Speed\nis $v = " + String.raw`\frac{d}{t}$, and $a \neq \frac{1}{b}$` },
  },
  { name: "an escaped single quote in a double-quoted string", reply: String.raw`{"kind": "text", "text": "it\'s 3"}`, value: { kind: "text", text: "it's 3" } },
  {
    name: "a brace in the prose before the real object",
    reply: "I will answer in the format {kind, text}.\n" + String.raw`{"kind": "text", "text": "x"}`,
    value: { kind: "text", text: "x" },
  },
  {
    name: "one-backslash commands next to a correct line break",
    reply: String.raw`{"kind": "latex", "latex": "x = \sqrt{2} \\\\ y = \infty"}`,
    value: lx(String.raw`x = \sqrt{2} \\ y = \infty`),
  },
];

/** Replies no rule can repair: the extractor must report a fault, never guess. */
export const BROKEN_REPLIES: readonly { readonly name: string; readonly reply: string }[] = [
  { name: "cut off", reply: String.raw`{"kind": "latex", "latex": ["x = 1", "y =` },
  { name: "prose only", reply: "I am sorry, I cannot read the handwriting in this picture." },
  { name: "keys without quotes", reply: String.raw`{kind: "latex", latex: ["x"]}` },
  { name: "a quote inside a string left bare", reply: String.raw`{"kind": "text", "text": "he said "hi" twice"}` },
];

/** Replies that parse but break the region schema, each with a word its fault must name. */
export const SCHEMA_FAULTS: readonly { readonly name: string; readonly reply: string; readonly want: "text" | "latex" | "graph" | "auto"; readonly names: string }[] = [
  { name: "the wrong kind", reply: '{"kind": "text", "text": "x = 1"}', want: "latex", names: '"kind" must be "latex"' },
  { name: "an unknown kind in auto", reply: '{"kind": "maths", "latex": ["x"]}', want: "auto", names: '"kind" must be one of' },
  { name: "latex as a number", reply: '{"kind": "latex", "latex": 7}', want: "latex", names: '"latex" must be a list of strings' },
  { name: "latex missing", reply: '{"kind": "latex", "text": "x = 1"}', want: "latex", names: 'kind "latex" needs "latex"' },
  { name: "text missing", reply: '{"kind": "text"}', want: "text", names: 'kind "text" needs "text"' },
  { name: "graph without edges", reply: '{"kind": "graph", "graph": {"nodes": []}}', want: "graph", names: '"graph" must be' },
  { name: "a node with no label", reply: '{"kind": "graph", "graph": {"nodes": [{"id": "a"}], "edges": []}}', want: "graph", names: "label must be a string" },
  { name: "doubts as an object", reply: '{"kind": "text", "text": "x", "doubts": {"read": "x"}}', want: "text", names: '"doubts" must be a list' },
  { name: "an image with no note", reply: '{"kind": "image"}', want: "auto", names: 'kind "image" needs "note"' },
  { name: "a bare string, not an object", reply: '"x = 1"', want: "text", names: "holds no JSON object" },
];
