/**
 * The words readRegion sends. They are written for open models of about 30 billion parameters,
 * which follow long or abstract instructions poorly: short numbered rules, one worked example of
 * the exact output for the kind asked, and the output format said again as the last thing read.
 */
import { styleSection, type StyleSheet } from "./style.ts";

export type RegionWant = "text" | "latex" | "graph" | "auto";

/** How the reply is delivered: the endpoint's native JSON schema output, or JSON in a fenced block. */
export type RegionDelivery = "json-schema" | "fenced";

export const REGION_PROMPT_VERSION = 1;

export const REGION_SYSTEM = "You copy handwriting from a picture into JSON. You copy; you never correct.";

const KEYS = "kind, text, latex, graph, doubts, note";

const AS_WRITTEN = [
  "Copy every mark exactly as written. Do not correct, complete or tidy anything. Wrong mathematics stays wrong.",
  'Add nothing that is not on the page: no list numbers such as "1." or "2.", no \\cdot or \\times, no brackets, no "+ C", no units, no missing steps.',
  'If you are not sure of a mark, write your best reading and put it in "doubts" with the other readings it could be.',
];

const FOR_KIND: Readonly<Record<Exclude<RegionWant, "auto">, readonly string[]>> = {
  text: [
    'Put the words in "text". Put a line break (\\n) between written lines.',
    "Mathematics inside the words goes between $ signs, as LaTeX.",
    'Set "latex" and "graph" to null.',
  ],
  latex: [
    'Put the mathematics in "latex" as a list: one LaTeX string for each written line, top to bottom.',
    'Set "text" and "graph" to null.',
  ],
  graph: [
    'The picture is a diagram of boxes or circles joined by lines or arrows. Put it in "graph".',
    'Each box or circle is a node: { "id": a short name you choose, "label": the words written in it }. Mathematics in a label goes between $ signs.',
    'Each line or arrow is an edge: { "from": a node id, "to": a node id, "label": the words written on it, or null }. Use only ids from your nodes.',
    'Set "text" and "latex" to null.',
  ],
};

const AUTO = [
  'First choose "kind":',
  '- "latex" when the picture is mathematics: put it in "latex", one string per written line.',
  '- "text" when it is mostly words: put them in "text"; mathematics inside goes between $ signs.',
  '- "graph" when it is boxes or circles joined by lines or arrows: nodes with id and label, edges with from, to and label.',
  '- "image" when it is any other drawing: say in "note" what is drawn, in one plain sentence.',
  "Set the fields of the other kinds to null.",
];

interface Example {
  readonly says: string;
  readonly reply: Readonly<Record<string, unknown>>;
}

const blank = { kind: null, text: null, latex: null, graph: null, doubts: [], note: null };

const EXAMPLES: Readonly<Record<RegionWant, Example>> = {
  text: {
    says: 'The picture shows two written lines, "Area of a circle" and "A = πr²". The r could also be a v.',
    reply: { ...blank, kind: "text", text: "Area of a circle\n$A = \\pi r^2$", doubts: [{ read: "r", alternatives: ["v"] }] },
  },
  latex: {
    says: "The picture shows x/2 + 5 = 9 and below it x = 6. The 6 is wrong, and it is copied as written. The 5 could also be an S.",
    reply: { ...blank, kind: "latex", latex: ["\\frac{x}{2} + 5 = 9", "x = 6"], doubts: [{ read: "5", alternatives: ["S"] }] },
  },
  graph: {
    says: 'The picture shows a box "prime number", an arrow labelled "needs" to a box "n > 1", and a line to a box "odd?".',
    reply: {
      ...blank,
      kind: "graph",
      graph: {
        nodes: [
          { id: "a", label: "prime number" },
          { id: "b", label: "$n > 1$" },
          { id: "c", label: "odd?" },
        ],
        edges: [
          { from: "a", to: "b", label: "needs" },
          { from: "a", to: "c", label: null },
        ],
      },
    },
  },
  auto: {
    says: "The picture shows x/2 + 5 = 9 and below it x = 6. The 6 is wrong, and it is copied as written.",
    reply: { ...blank, kind: "latex", latex: ["\\frac{x}{2} + 5 = 9", "x = 6"] },
  },
};

const FENCE = "\x60\x60\x60";

/** The format, said the same way in the first message and in the repair. */
export function formatLine(delivery: RegionDelivery): string {
  const where =
    delivery === "fenced"
      ? "Answer with one " + FENCE + "json block holding one JSON object, and nothing before or after it."
      : "Answer with one JSON object and nothing else.";
  return [where, "Its keys: " + KEYS + ".", "Inside JSON strings, write every LaTeX backslash twice: \\\\frac, \\\\pi."].join("\n");
}

function exampleBlock(want: RegionWant, delivery: RegionDelivery): string {
  const ex = EXAMPLES[want];
  const json = JSON.stringify(ex.reply);
  return ["Example. " + ex.says, "Answer:", delivery === "fenced" ? FENCE + "json\n" + json + "\n" + FENCE : json].join("\n");
}

export interface RegionHints {
  /** The person's style sheet: how they shape marks that look alike. */
  readonly style?: StyleSheet;
  /** The concept or subject the region is about, for example "solving linear equations". */
  readonly about?: string;
  /** The most characters of the style sheet sent. */
  readonly styleChars?: number;
}

/** The text that goes with the picture: rules, hints, one example, then the format. Pure. */
export function regionPrompt(want: RegionWant, delivery: RegionDelivery, hints: RegionHints = {}): string {
  const rules = [...AS_WRITTEN, ...(want === "auto" ? AUTO : FOR_KIND[want])];
  const lines = ["Copy the handwriting in this picture.", "", "Rules:", ...rules.map((r, i) => i + 1 + ". " + r)];
  if (want !== "auto") lines.push(rules.length + 1 + '. Set "kind" to "' + want + '".');
  const about = hints.about?.trim();
  if (about) lines.push("", "The page is about: " + about + ". Use this only to choose between readings the marks allow.");
  if (hints.style) {
    const section = styleSection(hints.styleChars === undefined ? { style: hints.style } : { style: hints.style, maxChars: hints.styleChars });
    if (section) lines.push("", section);
  }
  lines.push("", exampleBlock(want, delivery), "", formatLine(delivery));
  return lines.join("\n");
}

/** The repair message: the exact faults, then the format again. Pure. */
export function regionRepairPrompt(faults: readonly string[], delivery: RegionDelivery): string {
  return [
    "Your answer above could not be used. What is wrong:",
    ...faults.slice(0, 6).map((f) => "- " + f),
    "Write the whole answer again. Fix only these faults. Read the picture the same way.",
    "",
    formatLine(delivery),
  ].join("\n");
}

/** The second, cheap pass: is one symbol really on the page. */
export function symbolQuestion(what: string, line: string): string {
  return [
    "Look only at the handwriting in the picture.",
    "Someone copied a line of it as: " + line,
    "Is " + what + " written on the page in that line?",
    "Answer with one word: yes or no.",
  ].join("\n");
}

const nullable = (schema: object) => ({ anyOf: [schema, { type: "null" }] });

/** The JSON schema for native structured output. Every key is required; unused ones are null. */
export const REGION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "text", "latex", "graph", "doubts", "note"],
  properties: {
    kind: { type: "string", enum: ["text", "latex", "graph", "image"] },
    text: nullable({ type: "string" }),
    latex: nullable({ type: "array", items: { type: "string" } }),
    graph: nullable({
      type: "object",
      additionalProperties: false,
      required: ["nodes", "edges"],
      properties: {
        nodes: {
          type: "array",
          items: { type: "object", additionalProperties: false, required: ["id", "label"], properties: { id: { type: "string" }, label: { type: "string" } } },
        },
        edges: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["from", "to", "label"],
            properties: { from: { type: "string" }, to: { type: "string" }, label: nullable({ type: "string" }) },
          },
        },
      },
    }),
    doubts: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["read", "alternatives"],
        properties: { read: { type: "string" }, alternatives: { type: "array", items: { type: "string" } } },
      },
    },
    note: nullable({ type: "string" }),
  },
} as const;

export const REGION_SCHEMA_NAME = "region_reading";
