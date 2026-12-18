# lara-bok

Turns the text of a book into checked [karta](../../packages/karta) data: concepts, links,
problems and where each one is. The book's text is never stored in the graph; for a source
that may not be shared, every statement is a short paraphrase with its span as a pointer.

The model is passed in as uttag's `Model`; tests use uttag's `fakeModel`.

## Input

A book is plain text or Markdown plus its karta `Source` (id, title, authors, licence, and
whether its text may be redistributed).

- Markdown `#` starts a chapter and `##` a section. In plain text a line starting "Chapter"
  or "Part" starts a chapter and a line starting "1.2" starts a section.
- Page markers alone on a line give pages: `<!-- page 12 -->`, `[page 12]`, `[[page 12]]` or
  `-- page 12 --`.
- `splitBook` cuts each section into windows of at most `maxChars` (6000) characters that
  overlap by `overlapChars` (400). Each window has its chapter, section, character range and,
  when markers exist, pages.

PDF is not read here. Extract the text first, one page marker per page; one permissively
licensed extractor is Mozilla's pdf.js (Apache-2.0). It is not a dependency.

## A run

`runBook({ book, model, statePath })` asks the model about each window with a JSON schema
(`WINDOW_SCHEMA`): concepts (title, kind, one_line, short), links between concepts seen so far
(prereq, uses, example-of, encompasses) each with the sentence that justifies it, and problems
(statement, concepts, difficulty, the answer and where the book gives it).

- Ids are stable, from karta's `allocateIds`. The same normalised title in several windows is
  one concept holding every span.
- After every window the graph is checked with karta's `checkGraph`. A bad answer (wrong
  shape, an unknown title, a checker fault, or for a source that may not be shared a copied run
  of more than `maxQuotedWords`, default 8) is asked again once with the faults. A second bad
  answer skips the window and records it in `refused`.
- The next window gets a running summary of the concepts so far within `summaryChars` (3000).
- The state (graph, justifications, refusals, usage) is saved to `statePath` after each
  window. Calling again with the same book and settings goes on from the first window not done;
  a state of another book or other settings is refused.

Links are asserted by the agent `lara-bok`; concepts have evidence `source` and their spans.
A problem's answer is kept as a `free` answer checked by a person; it is empty when the book
gives none.

## Across books

`joinBooks({ books, model })` puts two or more book graphs together, proposes same-as pairs
with karta's `proposeSameAs`, and asks the model about each with both definitions side by side.
"yes" joins the pair through karta, "related-but-different" adds a `contrasts` link, "no"
leaves them apart. A join karta refuses is recorded and left out.

## Command line

```sh
bun run apps/lara-bok/src/main.ts read book.md --id calc --title "Limits" --author "A. Author" \
  --licence public-domain --redistributable --state job.json --out calc.json --model sonnet
bun run apps/lara-bok/src/main.ts join calc.json other.json --out both.json --model sonnet
```

Without `--yes` it prints the estimate (windows times estimated tokens, and the worst case with
every retry) and sends nothing. With `--yes` the model is wrapped in uttag's `withLimits`:
`--max-calls` (default: the worst-case calls), `--max-cost` with `--usd-in` and `--usd-out`,
and `--ledger` for a JSONL ledger. `--model-kind openai --base-url <url>` uses an
OpenAI-compatible endpoint whose key is read at call time from the variable named by
`--key-env` (default `LARA_BOK_API_KEY`). The default kind is the Claude Code CLI in safe mode.

## Fixture

`fixtures/limits-and-derivatives.md`: two short chapters written for this repository and
dedicated to the public domain.
