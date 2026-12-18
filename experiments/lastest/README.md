# lastest: the blind reading test

Reads about ten of your handwritten pages and some public examples with cheap models through
OpenRouter, with Claude Haiku, and with Mathpix as the yardstick. Each reading is scored against
the truth you wrote. The readers never see the truth.

The test items are data on your disk. They live under the repository's `data/` folder, which git
ignores, so they are never committed. The command refuses a set folder that git would track, and
prints, before it starts, the set folder it reads and every file it writes.

## Add a page

1. Photograph or scan the page. PNG, JPEG, WebP or GIF. Keep it under about 1.5 MB, because
   Mathpix takes at most 2 MB of base64.
2. Put it in the set folder (by default `data/lastest/set/`) under a short id:
   `own-page-03.jpg`. An id is lower-case letters, digits and hyphens.
3. Beside it, write the truth as `own-page-03.truth.json`.

The loader refuses the whole set when an image has no truth, a truth has no image, an id does not
match its file name, or a public item has a licence it does not know.

## Write the truth

```json
{
  "id": "own-page-03",
  "source": "own-page",
  "licence": "own",
  "lines": [
    { "kind": "text", "text": "Solve for $x$" },
    { "kind": "math", "latex": "x^2 - 5x + 6 = 0" },
    { "kind": "math", "latex": "\\begin{aligned} x &= 2 \\\\ x &= 3 \\end{aligned}" }
  ],
  "notes": "pencil, a little smudged at the bottom"
}
```

- `source`: `own-sheet` (a worksheet you filled in), `own-page` (your own page) or `public`.
- `licence`: `own` for your pages. A public item needs one of `CC0-1.0`, `CC-BY-4.0`,
  `CC-BY-SA-4.0` or `public-domain`.
- `lines`: what is written, top to bottom, one entry per written line. Copy mistakes as written.
- A text line holds words; math inside a sentence goes between `$` signs.
- A math line holds LaTeX with no `$` or `\\[`. Working that runs over several lines can be
  one line per written line, or one `aligned` block with `\\\\` between lines, as the
  readers are asked to give it.
- A list number before a line ("2.") may start the text or LaTeX, or go in a `"label"` field
  of the line. Either way it is scored apart from the line, as "Labels right".
- Leave out drawings and crossed-out work: they are not scored.

How it is scored: spacing, `x^{2}` against `x^2`, `\\left(` against `(` and the like do not
count as errors (blicka's normal forms).

## How the doubt marks are scored

A reader can mark a part of what it read as doubtful and give other readings. The marks are
judged against your truth, one character at a time. Spaces are not counted.

- **Doubt precision**: of the characters under a mark, the share that deserved one. A character
  deserves a mark when it was read wrong, or when the reading differs from the truth and the
  truth is one of the mark's other readings. A mark on a character read right is a false alarm,
  even when its other reading looks alike: a right "Ä" marked with "A" counts against the reader.
- **Doubt recall**: of the characters read wrong, the share under a mark. A second column counts
  a wrong character right beside a mark too, so you can see near misses.
- **Doubt coverage**: the share of all characters read that sit under a mark. Many marks, or
  wide ones, raise it.
- **Doubt F1**: precision and recall in one number. It is high only when the marks are few and
  on the errors.

An example: two letters of "the quick brown fox" are read wrong. A reader that marks just those
two scores precision 100%, recall 100%, coverage 13% and F1 100%. A reader that marks every
letter also has recall 100%, but precision 13%, coverage 100% and F1 22%.

## Run it

```sh
bun experiments/lastest/src/cli.ts run --set data/lastest/set --out data/lastest/results.jsonl --cap 10 --seed 1
bun experiments/lastest/src/cli.ts report --set data/lastest/set --out data/lastest/results.jsonl
```

- `--cap`: the most it may spend, in US dollars, across every run that shares this results file.
  The default is 10. It is checked before every call against the ledger, and again by uttag's
  limits on every model call. A reading through blicka may take two calls (one repair round), so
  room for both is required before the first is sent.
- `--seed`: the shuffle of the order and the opaque names. Keep it to resume a run.
- `--style <file.json>`: a blicka style sheet. With it, the language models read every page a
  second time, given the sheet, as a separate condition. Mathpix runs in the plain condition only.
- `--contestants <file.json>`: who reads. Without it: Mathpix and Claude Haiku. For example:

```json
[
  { "name": "mathpix", "engine": "mathpix" },
  { "name": "claude-haiku", "engine": "claude-code", "model": "haiku", "isolation": "safe-mode" },
  { "name": "small-vl", "engine": "openrouter", "model": "<vendor/model>", "providers": ["<provider slug>"], "estimateUsdPerPage": 0.01 }
]
```

An OpenRouter contestant must name the providers you allow; no other provider is used.

Keys come from the environment, read at each call: `OPENROUTER_API_KEY`, `MATHPIX_APP_ID`,
`MATHPIX_APP_KEY`, and `ANTHROPIC_API_KEY` only for a `claude-code` contestant with
`"isolation": "bare"`. A run that needs a variable that is not set does not start; it names the
variable.

Beside the results file it writes `results.ledger.jsonl` (every call and its cost),
`results.intents.jsonl` and `results.report.md`. Before every paid call, model or Mathpix, a line
naming the item, contestant, condition and estimate is written to the intents file and synced to
disk. A stopped run resumes: a reading already in the results is not read again. A reading with
an intent or a ledger entry but no result is printed as "possibly paid, result lost", written as
"lost", and not sent again unless you pass `--retry-lost`. An intent with no ledger entry counts
at its estimate against the cap. Lost readings are left out of the report's tables.

## What is sent to whom

- To each reader: the page image and nothing else. Never the truth, the id or the file name.
  - OpenRouter (`openrouter.ai`), passed on only to the providers you list, with no fallback:
    the image, blicka's fixed instructions and, in the style condition, the style sheet.
  - Claude Haiku, through the Claude Code program on this Mac (safe mode, no tools): the same.
  - Mathpix (`api.mathpix.com/v3/text`): the image only, with `improve_mathpix: false`, which
    by their privacy page means no image data or derived information is kept on disk.
- Your keys go only to their own service, as a request header. They are never written to a file,
  a log or the report.
- Kept on this Mac only, under `data/`: the images, the truth, the readings, the ledger and the
  report.
