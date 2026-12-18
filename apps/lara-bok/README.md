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

`runBook({ book, model, stateDir })` asks the model about each window with a JSON schema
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
- Everything of a job sits in its state folder `stateDir`: `state.json` (graph,
  justifications, refusals, usage), saved after each window; `calls.jsonl`, the call log; and
  the command line's `ledger.jsonl`. Calling again with the same book and settings goes on
  from the first window not done; a state of another book or other settings is refused.
- Before each call an intent line is written and synced; after it a result line. An accepted
  answer is kept whole; a refused one only as a hash and its faults, so copied book text is
  never stored. On a resume a logged answer of a window not yet saved is used again, not paid
  for again (a refused one is replayed as its faults). A call possibly paid whose result never
  came, either stopped with no result or failed after it was sent (a client timeout, say), is
  told (`onLost`), counted in the usage at its estimate, and its window is not sent again
  unless `retryLost` is set.
- Each call carries the tag `lara-bok:window#<call id>`, and the intent line holds the same
  tag, so a lost call is matched to its ledger entry exactly.
- For a source that may not be shared, each title (at most 80 characters), field, and the
  fields of one concept or problem joined, is checked for runs copied from the current window
  and from every window shown before. Earlier windows are kept as hashes of word runs, at most
  250,000 (`DEFAULT_SEEN_GRAMS`, about a 600-page book); past that the oldest go first.

Links are asserted by the agent `lara-bok`; concepts have evidence `source` and their spans.
A problem's answer is kept as a `free` answer checked by a person; it is empty when the book
gives none.

## Exercises

`runProblems({ book, graph, model, stateDir })` reads the windows under a heading that names
exercises or problems ("Exercises 2", "Problem set") and adds each exercise to the book's
graph: its number (kept in the statement as "Exercise <number>: ..."; karta has no field for
it), the concepts it exercises by id (chosen from the chapter's concepts), a difficulty guess,
the book's answer only when the window prints one, and the window's span. The paraphrase rule
and copied-run checks are those of the read pass. It keeps its own `problems-state.json`,
`problems-calls.jsonl` and `problems-ledger.jsonl`. A problem's id comes from the book, a
hash of its chapter heading and its number.

## Report

`graphReport(graph)` returns Markdown: the concepts by book and chapter, the study order with
each concept's prerequisites and the longest chain to each concept nothing needs, the concepts
with no prerequisite link either way (likely extraction misses), and each same-as join and
contrast with both definitions side by side. Model text is escaped so it renders as plain
text, never as markup or HTML.

## Across books

`joinBooks({ books, model })` puts two or more book graphs together, proposes same-as pairs
with karta's `proposeSameAs`, and asks the model about each with both definitions side by side.
"yes" joins the pair through karta, "related-but-different" adds a `contrasts` link, "no"
leaves them apart. A join karta refuses is recorded and left out.

## Command line

```sh
bun run apps/lara-bok/src/main.ts read book.md --id calc --title "Limits" --author "A. Author" \
  --licence public-domain --redistributable --state jobs/calc --out calc.json --model sonnet \
  --max-usd 2 --usd-in 3 --usd-out 15
bun run apps/lara-bok/src/main.ts problems book.md --graph calc.json --id calc --state jobs/calc \
  --out calc-ex.json --model sonnet --max-usd 1 --usd-in 3 --usd-out 15
bun run apps/lara-bok/src/main.ts join calc-ex.json other.json --state jobs/calc --out both.json \
  --model sonnet --max-usd 1 --usd-in 3 --usd-out 15
bun run apps/lara-bok/src/main.ts report both.json --out both.md
bun run apps/lara-bok/src/main.ts put --graph both.json --server http://127.0.0.1:<port>
```

Without `--yes` it prints the estimate (windows times estimated tokens, and the worst case with
every retry) and sends nothing. With `--yes`, `--max-usd` with `--usd-in` and `--usd-out` is
required, and the model is wrapped in uttag's `withLimits` over the pass's own JSONL ledger in
the state folder (`ledger.jsonl` for read, `problems-ledger.jsonl`, `join-ledger.jsonl`), so
`--max-usd` and `--max-calls` (default: the worst-case calls of the pass) hold for that pass
across stops and never count another pass's calls. `problems` and `join` print their own
total and the read pass's total in the same folder. A lost call missing from the ledger is added to it at its
estimate. `--retry-lost` sends a window whose call was lost again. `--model-kind openai
--base-url <url>` uses an OpenAI-compatible endpoint whose key is read at call time from the
variable named by `--key-env` (default `LARA_BOK_API_KEY`). The default kind is the Claude Code
CLI in safe mode.

`put` checks the graph with karta and sends it to Lära's server with `PUT /api/graph` and the
JSON body `{ "graph": ... }`. Only https, or http to 127.0.0.1, ::1 or localhost, is allowed;
redirects are refused. When the server refuses, its faults are printed.

## Fixture

`fixtures/limits-and-derivatives.md` and `fixtures/change-and-motion.md`: short chapters
written for this repository and dedicated to the public domain. `fixtures/sequences.md` has
two exercise sections for the problems pass. The second names three of the
first's concepts differently; `two-books.test.ts` reads both and joins them.
