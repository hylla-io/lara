/**
 * The words the course pipeline sends. The graph builder's system prompt is data: ten lines,
 * the whole of what the stripped Sonnet harness is told besides each task's own message.
 */

/** The stripped Sonnet's whole system prompt, one line per rule. It replaces Claude Code's own. */
export const GRAPH_BUILDER_SYSTEM_LINES: readonly string[] = [
  "You turn a reader's notes about a book into strict data for a study graph, and plan study and games from that graph.",
  "The reader has the whole book and you do not: use only what the notes and the reader's answers say.",
  "Never add a concept, problem, step, hint or answer of your own unless the task asks you to write one.",
  "Every concept and problem you give says where it is in the book: a section exactly as listed, or null for the chapter.",
  "Keep the book's names and notation; write each definition as a short paraphrase in your own words.",
  "When the notes leave something unclear and the task allows questions, ask the reader short questions instead of guessing.",
  "Name a concept only by an exact title or id you were given, or one you define in the same reply.",
  "A prereq link means its first end must be learned before its second; give only links the notes support.",
  "Reply only through the structured reply and fill every field; an empty list is better than filler.",
  "If the task cannot be done from what you were given, return empty lists: a person will look.",
];

export const GRAPH_BUILDER_SYSTEM = GRAPH_BUILDER_SYSTEM_LINES.join("\n");

/** What Savant is told: it holds the whole book and answers in prose or loose JSON. */
export const SAVANT_SYSTEM = [
  "You have one whole book, given first. Answer each question about it in prose or loose JSON.",
  "Give definitions and theorems as the book states them, exercise numbers as printed, and where each item is: chapter, section, page.",
  "Say plainly when the book does not say something. Never make up an item, a number or an answer.",
].join("\n");

export function outlineQuestion(): string {
  return [
    "Give the outline of the book as JSON only, in this form:",
    '{"chapters": [{"number": "1", "title": "the heading as printed", "start": "page 3, or null", "sections": ["1.1 a section heading as printed"]}]}',
    "List each numbered chapter once, in book order. Parts, the preface, the contents, appendices, solutions and the index are not chapters.",
  ].join("\n");
}

export function chapterQuestion(chapter: string | undefined, sections: readonly string[]): string {
  return [
    `For ${chapter !== undefined ? `the chapter "${chapter}"` : "the book"}, list:`,
    "- each concept, with its definition as the book states it;",
    "- each theorem, with its statement;",
    "- each worked example, in a line;",
    // The statement with its mathematics: without it stage B can only name an exercise ("Evaluate the limit of a polynomial"), never pose it.
    "- each exercise and problem, with its number as printed, its whole statement with every expression, equation and value it gives in the book's notation, and whether and where the book gives its answer;",
    "- for each item, what it needs from earlier in the book, by name;",
    "- for each item, its section and page.",
    ...(sections.length > 0 ? ["The sections are:", ...sections.map((s) => `- ${s}`)] : []),
  ].join("\n");
}

/**
 * Stage A's question of the statement repair: the whole statements of the listed exercises of
 * one chapter. Asked only of chapters whose problems name an exercise without posing it.
 */
export function statementsQuestion(chapter: string | undefined, numbers: readonly string[]): string {
  return [
    `For ${chapter !== undefined ? `the chapter "${chapter}"` : "the book"}, give the statement of each exercise listed below, as the book prints it.`,
    "For each exercise: its number as printed; its whole statement, with every expression, equation, function, matrix, set and given value written out in LaTeX between $ signs, in the book's notation; and its section.",
    "Books number exercises again in each section: give each listed exercise of its own section, with that section.",
    "When an exercise uses a figure, a table or an earlier example, say in words and LaTeX what it gives.",
    "When the chapter has no exercise of a number, say so. Never make up an exercise or a value.",
    "The exercises:",
    ...numbers.map((n) => `- ${n}`),
  ].join("\n");
}

export function followUpQuestion(chapter: string | undefined, question: string): string {
  return `A question about ${chapter !== undefined ? `the chapter "${chapter}"` : "the book"} from the person turning your notes into data:\n${question}`;
}
