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

## A library of books

A library is a folder holding `library.json`: several books, each with its own karta graph and
source marks, the join's decisions and a person's rulings on them.

- `addBook(library, graph)` adds one book's graph (one source, no joins yet).
- `joinCandidates` proposes pairs of concepts from different books by name (titles and aliases,
  karta's `nameSimilarity`) or by definition, through an injected `DefinitionScorer` (default:
  content-word overlap). A proposal is never a merge.
- `joinLibrary` asks the model about the pairs in small batches (`DEFAULT_BATCH_SIZE` 6) with
  `JOIN_SCHEMA`: for each pair `same`, `different` or `one-generalises-the-other` (with the
  general side), a reason, and how the books' notation differs. Each verdict is a recorded
  decision. A `same` verdict is applied only when the names (titles or aliases) match, at least
  `DEFAULT_MIN_NAME_FOR_SAME` 0.8, and the definitions agree, at least `DEFAULT_MIN_AGREEMENT_FOR_SAME`
  0.25, by `definitionAgreement`: content-word overlap with a stop list and common mathematical
  words left out, each word weighted by how rare it is across the library's definitions.
  Otherwise it is held, with the reason, until a person accepts it, so no merge rests on the
  model's word alone; a join under other names always needs a person. Every call goes through a call log
  (`library-join-calls.jsonl`) keyed by the batch's content, and the library is saved after each
  batch, so a stopped join goes on without paying again; a call possibly paid and lost is not
  asked again without `retryLost`.
- `mergeLibrary` rebuilds one graph from the books and the decisions in force: `same` joins
  through karta (with its merge record), `one-generalises-the-other` adds an `encompasses` link
  labelled "generalises", the rest do nothing. With it comes a concept map: for each concept,
  per book, its name there, its definition there and where it is, and the notation differences.
- `overrule` adds a person's ruling; the newest is in force, and `clear` drops them. Since the
  merged graph is always rebuilt, a ruling undoes or makes a merge at once. A decision whose
  definitions changed since it was made is stale: left out, and asked again.
- `libraryReport` gives the library as Markdown.

## The whole-book route

`runWholeBook` sends the whole book as the same first text of every call, so a provider that
caches a repeated prefix reads it from its cache after the first call, and asks one question
per pass: the concepts of each chapter (with the section each is in), the dependencies among all
of them, the problems. Nothing is cut into windows or stored but the answers, kept in the call
log `whole-calls.jsonl`; a second run replays them and pays nothing. Answers are checked as in
the windowed read and asked again once with their faults.

`SUBQ_SAVANT` holds what a reader found about SubQ Savant: an OpenAI-compatible endpoint at
`https://api.subq.ai/v1`, model `subq-savant-1.4`, a context of 4 million tokens, cached input
cheaper than fresh. As the reader reported, unverified: nothing here has called it.
`savantModel` makes the uttag model; its key is read from `SUBQ_API_KEY` at each call.
`estimateWholeBook` guesses the cost before any call from the prices you pass in
(`CachedPrices`, with a note on where they come from), and `wholeBookRefusal` refuses a book that
does not fit the context or whose worst case (no cache, every retry) is over the cap.

## The course pipeline

`runCourse` builds a course from a folder holding `course.json` (books and problem sets, each with its
file and karta `Source`). Every model is passed in; tests use fakes.

- Loaders (`loadText`): Markdown, plain text (a Project Gutenberg file loses its licence header and
  footer), HTML (h1 a chapter, h2 a section) and LaTeX (\chapter, \section). PDF goes through the
  `PdfTextExtractor` interface; no extractor is a dependency (pdf.js, Apache-2.0, would fit it).
- Stage A (`BookReader`): Savant gets the whole book as the same first text of every call, a cached
  prefix, and answers in prose or loose JSON: the outline, then per chapter its concepts with their
  definitions as the book states them, theorems, worked examples, exercises by number, and what each needs.
- Stage B (`buildBookGraph`): the stripped Sonnet turns each chapter's answer into strict karta pieces
  (`PIECES_SCHEMA`) or asks up to `maxQuestions` (3) questions, put to Savant, for at most
  `maxRounds` (2) rounds. A concept whose title Savant never said, or an exercise number it never
  printed, is refused: nothing is invented. Places must be the chapter's sections; assemble and karta's
  checker run as in the read pass. A refused reply is asked again once with its faults, then held.
  Its whole system prompt is `GRAPH_BUILDER_SYSTEM`, ten lines.
- Statement repair (`repairStatements`, `course run --repair-statements`): stage A of the first runs asked for each
  exercise's number and where its answer is, never its statement, so many problems only name their exercise
  ("Evaluate the limit of a polynomial algebraically."). karta's `thinStatement` finds them: a body under 60
  characters with no mathematics, or one a model marked as not in the notes. For each chapter holding some, Savant
  gets one new question on the same book prefix (the whole statements of the listed exercises, in LaTeX, each with its
  section, as books number exercises again in each section), then Sonnet rewrites only those statements in batches of
  25 (`STATEMENTS_SCHEMA`, refs p1, p2...), checked as stage B's problems are: the number must be printed in the new
  notes, the statement must pose the exercise, and a book that may not be shared keeps at most 8 words in a row from
  it. Ids, concept ties, hints and solutions stay; a statement not recovered keeps its old text and is listed in
  `held.json` (reason `thin-statement`, with its section). Its two logs, `jobs/<id>/statements-savant-calls.jsonl` and
  `statements-sonnet-calls.jsonl`, are its own, so the logs of stages A and B replay as they are; a statement is in no
  message of stages C to E, so they replay too. Without the flag the repair asks nothing and replays its logs, so a later
  run keeps the repaired statements. `course plan --repair-statements` counts it per book (lines A2 and B2).
  A second pass (`statements-sections.ts`) runs for a book once the first pass's logs answer every call of it: the
  problems still thin are asked again in groups of at most 15, by section (each item with its label as printed,
  "Example 9", "Try It #2", "16.7.11", its section and what it is about), one Savant question and one Sonnet rewrite
  a group, matched by section and label. A problem whose first notes say the book's text lacks its mathematics
  ("the supplied text prints only the numbers") is not asked again. Its own logs,
  `statements-sections-savant-calls.jsonl` and `statements-sections-sonnet-calls.jsonl`; the plan counts it exactly.
- Statements from the book's source (`statementsFrom` in a book of course.json, `openstax/statements-from-source.ts`): after the
  statement repair, a problem that still only names its exercise is posed in the book's own words, by rule, with no call,
  from an items file the OpenStax converter wrote (below). Its label and chapter (and, where the book numbers again in each
  section, its section) find the item: "Exercise 54" an exercise, "Example 7", "Try It #2", "Checkpoint 7.4", a bare "7.8"
  (a checkpoint or an example: the words choose, a tie is not guessed), a range "10–13" (each, under their shared
  instruction). The statement is the group's instruction ("For the following exercises, ...") and the item, mathematics in
  LaTeX, then a second block with the licence's attribution; the problem is marked redistributable. Only a book course.json
  marks redistributable under a licence that allows it is read so (karta's `sourceMayShare`); any other is refused, as its
  words may only be paraphrased. A found item whose words share none (by their first five letters) with the old statement
  is not used: the number may name another exercise than stage B meant, so it stays in held.json with the book's text.
  Ids, concept ties, answers, hints and solutions stay.
- Stage C: the library join already here, then `mergeLibrary`. A generalisation whose link the graph already holds
  is applied, not refused as the same edge given twice. With `"joinHeldByRule": true` in course.json, a held "same"
  verdict is joined with no call when both concepts have one name and kind and their definitions share a term with
  mathematics in it, or their books' tracks are of one family (`library-rules.ts`, `held-joins.ts`), unless a
  decision in force keeps two of the concepts it would join apart. Those joins change the merged graph, so the
  stages after the join ask again for what they touch; the plan counts it.
- Problem sets (`parseProblemSet`, `ingestProblemSets`): olympiad papers by year and number, puzzle
  collections by number; each problem gets its source, year, number, topic tags (concepts of the
  graph, chosen by the model), a difficulty, and no solution. Each call carries one batch of 8 problems
  and only that batch's shortlist (`tagLayout`, `shortlist.ts`): concepts found by word overlap
  (BM25-like weights: a word's rarity in its set times its rarity among concepts, title words three
  times, examples half), the best 10 a problem, at most 56 a batch, plus the broad tools the graph has
  (induction, pigeonhole, contradiction, modular arithmetic, parity...), numbered; the model answers
  numbers, and a number off the list is dropped. So a call stays under about 6,000 tokens however
  large the library. Each call's window is the hash of its message: a rerun asks nothing, and a grown
  library asks only the batches whose shortlist changed; the log is never set aside for it. A source's
  "Solutions" part only marks that the source answers a problem. A source that may not be shared keeps
  only the problem's name and link, never its text. A problem that shares no telling word with any
  concept is not asked, and one the model fits nothing to is not added: both are listed as untagged.
- Stage D (`planCurriculum`): the tracks of `LEARNER_TRACKS` (relearn: precalculus, trigonometry,
  calculus 1 to 3, differential equations; new: proof writing, linear algebra, abstract algebra, real analysis,
  applied mathematics; fun: puzzles, olympiad problems) as units of concepts, readings and problems, in bounded calls.
  First by rule, with no call (`curriculumLayout`): each concept's track from where the books teach it
  (`routeConcepts`: a book's track from course.json's `track` or its title, a chapter moved to a track that takes it,
  such as "Trigonometric Functions" of a precalculus book; a joined concept to the most basic of its tracks; a concept
  with no place by its links), one teaching order of the whole graph that puts every concept after what it needs
  (`teachingOrder`), and each track cut into parts of at most `DEFAULT_PART_CONCEPTS` (120). One call per part asks
  the model to group its numbered concepts into named units of 5 to 12. `readUnits` checks an answer: a few dropped,
  doubled or unknown numbers or a concept before its need are repaired by rule (`repairUnits`), more and the part is
  asked again once with its faults; a part refused twice, or whose call was lost, is grouped by section
  (`unitsByRule`) and noted in held. Every concept ends in exactly one unit, or in the curriculum's `held` with its
  reason; `placementFaults` proves it, and each unit's `needsFrom` lists what it needs from other tracks. Book
  problems go to the unit where the last of their concepts is taught (at most `MAX_UNIT_PROBLEMS` a unit, every
  problem stays on its concepts' pages); a fun track's units are its sets' problems, by rule. A track with no content
  is `empty`. The call log `jobs/curriculum-units-calls.jsonl` keys each part by the hash of its message, so a
  stopped run asks only parts not answered. Review points (`reviewPoints`, karta's scheduler) and a placement check
  per track (`placementProbes`, `skippableUnits` with karta's placement) are by rule; the units go into the graph as
  karta lessons and tours and karta's checker runs.
- Stage E (`generateGames`): "what does this need", "match statement to name" and a daily puzzle by
  rule; "spot the wrong step" and three-level hints for an olympiad problem of the week by the model,
  checked by `gameFaults` and marked for a person.
- Everything goes through call logs under `jobs/` in the folder: a second run pays for nothing. Outputs:
  `books/<id>.json`, `merged.json`, `course-graph.json`, `curriculum.json`, `games.json`, `held.json`.

```sh
bun apps/lara-bok/src/cli.ts course plan --library <folder> [--savant-usd-in <p> --savant-usd-cached-in <p> --savant-usd-out <p>] [--sonnet-usd-in <p> --sonnet-usd-out <p>]
bun apps/lara-bok/src/cli.ts course run --library <folder> --yes-spend-up-to <usd> <all five prices>
bun apps/lara-bok/src/cli.ts course run --library <folder> --repair-statements --yes-spend-up-to <usd> <all five prices> [--sonnet-notional-cap <usd>]
bun apps/lara-bok/src/cli.ts course run --library <folder> --from D --yes-spend-up-to <usd> --sonnet-usd-in <p> --sonnet-usd-out <p> [--sonnet-notional-cap <usd>]
bun apps/lara-bok/src/cli.ts course plan-curriculum --library <folder> [--sonnet-usd-in <p> --sonnet-usd-out <p>]
bun apps/lara-bok/src/cli.ts course credit --library <folder>
bun apps/lara-bok/src/cli.ts course openstax-problems --library <folder> [--dry-run]
```

`credit` writes each source's credit into the built `course-graph.json` in place, with no model and no call:
the licence's full name and address, the book's address, its publisher and what was changed, from the licence
record beside an OpenStax book's items file (`<slug>.source.json`) and from the fields course.json gives a source
(`licenceName`, `licenceUrl`, `url`, `publisher`, `changes`; a problem set's `link` is its address). Nothing
else in the graph changes; the first change keeps the old graph as `course-graph.pre-credit.bak.json`, and a second
run changes nothing. A course run writes the same credit as it writes the graph (`course/credit.ts`).

`openstax-problems` makes the OpenStax books' problems workable from their items files, in place, with no model
and no call (`openstax/book-problems.ts`): a problem that only pointed at the book ("Exercise 9–18: …") is found
by its chapter, section, kind and number and posed in the book's words, a range or list split into one problem an
exercise (the first keeps the id; the others get an id from their item); the book's worked solution becomes hints,
one step at a time, and its answer a check where it is one number or one expression; the items the course never
listed are added where a rule ties them to a concept for sure (same instruction group as a listed problem, the
example right before a Try It or checkpoint, a section with one concept, or a concept name the item's words share),
marked so a page lists them only on request; the book's figures are figure blocks where its texts stand them
(statement, hints, solution); an item whose statement leans on a figure the course does not hold (its media file not
in the book's media folder and named in its manifest, a picture left as words, or a figure named with none shown) is
marked so practice picks it last.
Formulas are mended where the source cut a bracket off (`openstax/math-edges.ts`, also used by the converter).
It releases the thin-statement holds of the problems it posed, prints what it did by book, keeps the graph and
`held.json` as they were in `.pre-openstax-problems.<day>.bak.json` beside them, and with `--dry-run` writes
nothing. A course run does the same as it writes the graph.

`plan` lists every call per stage and model with token and cost guesses (prices only from the flags)
and the caps, and sends nothing. Stage C is estimated from the library's real concept counts when it exists
(`joinCount`: pairs of books already judged are done, the rest at `CANDIDATES_PER_SMALLER_CONCEPT` 1.6 pairs per
concept of the smaller book), and stage D is counted from the graph in `merged.json` when it holds every book
(`stageDCount`: one call per part, parts answered in the log left out); otherwise each says it is a guess.
`run --from D` skips stages A to C and builds stages D and E on `library.json` as the last run left it, merged again
by rule; Savant is not called. `plan-curriculum` prints stage D read-only: each chapter's track and why, each
call with its tokens, and the total. `run` refuses without `--yes-spend-up-to`, needs all five prices,
refuses when the expected cost is over the cap, and wraps both models in `withLimits` over one ledger,
`course-ledger.jsonl`, with that dollar cap and the plan's worst-case call count.

## OpenStax books from their source

OpenStax publishes each book's source as CNXML with MathML in a public repository (Precalculus 2e in
`openstax/osbooks-college-algebra-bundle`, Calculus Volumes 1 to 3 in `openstax/osbooks-calculus-bundle`). Text
extracted from the PDF loses the formulas; the source keeps them. `openstax/` reads it with no dependency:

- `xml.ts`: a small tolerant XML reader. `mathml.ts`: MathML to LaTeX for the subset the books use; an element it does
  not know keeps its content and is counted, a character with no LaTeX is kept and counted, an approximation is counted.
- `cnxml.ts`: a collection and its modules to Markdown ("#" a chapter, "##" a section) with $…$ LaTeX, and every
  numbered item (example, Try It, checkpoint, exercise) as data with its number as printed. CNXML numbers nothing, so the
  book's rule is reproduced: "precalculus" style counts examples, Try Its, figures, tables and section exercises again in
  each section, and the chapter's review exercises and practice test from 1; "calculus" style prints examples,
  checkpoints, figures, tables and numbered equations as chapter.n and counts exercises through the chapter, on into its
  review exercises. Sections of another edition that shares the modules (`coreq-skills`) are left out. A figure is kept
  as a picture: a line `![alt](../media/<file>)` where it stands (in the Markdown with its number and caption under
  it), and the item names it (`figures`: file, the book's alt text, caption, number). An item brings the figures its
  words name ("Figure 3", a link) from the section's text, and a group's instruction the figure printed under it. A
  picture in a table's cell stays words ("[image: …]").
- `media.ts`: the media files the items show, fetched from the book's own public repository at the commit its record
  names (`https://raw.githubusercontent.com/openstax/<repository>/<commit>/media/<file>`, nothing else), at most four
  at a time with a generic User-Agent, tried again after a growing wait, each checked to be a JPEG, PNG or GIF by its
  first bytes and at most 5 MB, under a total cap, written whole into `<book>/media/` with `manifest.json` (sha256 and
  size of each). A stopped run resumes: a picture already in the folder is kept.
- `check-numbers.ts`: checks those numbers against the old PDF text, where an item's first words survived.
- `source-items.ts`: the items file, with the licence record: repository, commit, collection, licence as the
  collection states it, and the attribution OpenStax asks for ("Access for free at openstax.org").

```sh
bun apps/lara-bok/src/openstax/cli.ts convert --bundle <repository folder> --collection precalculus-2e --style precalculus \
  --repository https://github.com/openstax/osbooks-college-algebra-bundle --commit <sha> --out <folder> [--pdf-text <old .txt>]
bun apps/lara-bok/src/openstax/cli.ts use-source --library <course folder> --book <source id> --items <path from the course folder> [--join-held-by-rule]
bun apps/lara-bok/src/openstax/cli.ts media --book <book folder> [--dry-run] [--section 1.1] [--max-total-mb <n>]
```

`convert` writes `<slug>.md`, `<slug>.items.json` and `<slug>.source.json` and prints the coverage and, with
`--pdf-text`, the numbering check. `use-source` sets the book's `statementsFrom` and its licence record from the items
file (redistributable when the licence allows it), after copying course.json to `course.pre-openstax.bak.json`. A
corrected licence record changes what stage B's replay accepts (no copy check), so the stages after the join ask again:
`course plan` counts it. `media` reads `<book>/web/<slug>.items.json` and fills `<book>/media/`; `--dry-run` lists what it
would fetch and asks for nothing. lara-server serves a figure read-only from there (GET
`/api/course/figure/<source id>/<sha>/<file>`, lara-server `course-figures.ts`). Fixtures: `fixtures/openstax/`, written
for this repository.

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
bun apps/lara-bok/src/cli.ts library add calc.json --library lib
bun apps/lara-bok/src/cli.ts library add book.md --whole-book --library lib --id alg --title "Algebra" --author "A. Author" \
  --licence public-domain --redistributable --usd-in <fresh> --usd-cached-in <cached> --usd-out <out> --dry-run
bun apps/lara-bok/src/cli.ts library join --library lib --model sonnet --max-usd 1 --usd-in 3 --usd-out 15 --yes
bun apps/lara-bok/src/cli.ts library report --library lib --out lib/report.md
bun apps/lara-bok/src/cli.ts library overrule <decision> --library lib --verdict different --reason "<why>" --by "<name>"
```

`library add --whole-book` prints the plan and the estimate and sends nothing without `--yes`;
`--dry-run` runs the plan on a fake model. With `--yes` it needs `--max-usd` and all three
prices, refuses before any call when the worst case is over the cap, and writes the answers'
call log under `lib/jobs/<id>`. `library join` writes `merged.json` and `concept-map.json` into
the library folder; `--dry-run` lists the batches.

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
