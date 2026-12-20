# tal

tal (Swedish for "speech") is speech to text for Lära: a mic button for talking to the tutor, and for
writing anywhere. It hints the page's words to the listener so names and terms come out spelled
right, and it can fix the text afterwards without changing what was said.

It is a small library with no dependencies. Plain data and pure functions, with the browser and the
network behind small interfaces. It reads no clock, key or environment of its own. It could be its
own repository.

Every choice is the owner's, in Settings › Speech. tal holds the list of choices, what each needs,
where the audio or text goes and what it costs. Apple's own dictation is always one of them.

## The parts

| File | What it does |
| --- | --- |
| `catalog.ts› | Listeners and fixers, with needs, where things go, prices, cost estimates, availability, and the settings check. |
| `terms.ts› | The page's terms worth hinting (names, maths words, identifiers, rare words), ranked and cut to a character budget. |
| `request.ts› | `POST {base}/audio/transcriptions› in both shapes, the answer read, every failure as a plain reason, the cost. |
| `upload.ts› | Two small transports for the multipart shape: fetch with a key (server), and an applet host's connection (device). |
| `fix.ts› | The fixing step: prompt, strict JSON answer, and a check that refuses a fix that drifts. |
| `mic.ts› | The mic button as a pure state machine, with the words to show at each step. |
| `capture.ts› | Recording: MediaRecorder against injected interfaces; a host bridge (interface only); Apple dictation needs none. |
| `ledger.ts› | One speech turn as a ledger keeps it; the listener's call in uttag's ledger shape; daily totals and a cap. |
| `transport.ts› | `Transport›, the same shape as uttag's, so uttag's fetch and connection transports fit without an import. |

## Listeners

| id | model | shape | prompt | key terms | price |
| --- | --- | --- | --- | --- | --- |
| `apple-dictation› | the keyboard's mic key | none | no | no | free |
| `whisper-large-v3@openrouter› | `openai/whisper-large-v3› (Together) | JSON base64 | yes | no | $0.0000075 a second |
| `parakeet@openrouter› | `nvidia/parakeet-tdt-0.6b-v3› (Together) | JSON base64 | ignored | no | $0.0000166667 a second |
| `gpt-transcribe@openai› | `gpt-transcribe› | multipart | yes | `keywords[]› | $0.0045 a minute |
| `custom› | any base and model the owner types | either | owner says | owner says | owner's price, or unknown |

Fixers: `none›; `chat› (any chat model id, through the app's chat client); `harness› (Claude Code on
the Mac, on the subscription, only while the Mac is reachable); `keywords› (the listener's own key
terms field, no second call).

`listenerAvailability(spec, env)› says which route a listener takes (the Mac with its key, else
this device's connection to the same host) or why it cannot run, in plain words. When the Mac is
away, the harness says so and points at this device's OpenAI-compatible connection.

`DEFAULT_SETTINGS› fixes only Apple dictation and no fixing. Its other fields (context off, 120
seconds, tap to toggle) are a starting point the owner changes.

## Facts used (checked 2026-12-20, verify before relying)

- OpenAI-compatible `POST {base}/audio/transcriptions›. Multipart fields: `file›, `model›,
  `prompt›, `language›, `response_format› (`json›). OpenRouter also takes JSON:
  `{model, input_audio: {data, format}, prompt, language, keyterms}›, with `data› plain base64
  (no data URI) and `format› one of `wav mp3 flac m4a ogg webm aac›.
- OpenRouter: `keyterms[]› repeated once per term in multipart; a model that cannot use them
  answers 400. 25 MB a request. Providers stop work after 60 seconds a request; split longer
  recordings. The answer is `{text, usage: {seconds, input_tokens, output_tokens, total_tokens, cost}}›.
  The prompt is passed on to Together, OpenAI and Groq.
- Prices: Whisper large v3 via OpenRouter (Together) $0.0000075 a second; Parakeet TDT 0.6B v3
  $0.0000166667 a second, ignores the prompt; OpenAI `gpt-transcribe› $0.0045 a minute, takes
  `keywords[]› and a prompt (the field name `keywords[]› is from the brief, not read on OpenAI's page).
- Safari and iOS MediaRecorder record `audio/mp4› (AAC). Check `MediaRecorder.isTypeSupported› at
  run time. `getUserMedia› needs a secure context, and may be missing inside a WKWebView custom
  scheme (unknown): `capture.ts› returns "not available" and the page offers Apple dictation.
- Whisper reads a prompt only up to about 224 tokens; `pageTerms› budgets 480 characters by default.

## The fixing step cannot drift

`checkFix(raw, answer)› refuses a fix, and keeps the raw text, when:

- the answer is not strict JSON `{text, changes: [{from, to, why}]}› (one code fence is allowed);
- it adds a run of more than 3 words, or a sentence made only of added words;
- the word-level edit distance passes `max(2, 34% of the raw words)›. A spelling fix (`lamda› to
  `lambda›) costs half an edit; two words heard as one costs one; a `$…$› span costs nothing only
  where it stands for spoken maths words whose letters and numbers it holds (`x squared plus one›
  to `$x^2 + 1$›);
- the length of the words, maths left out, changes by more than half or 60%;
- a negation is added or dropped (not, no, never, inte, aldrig, …), or a number appears that was not said.

## Tests

`bun test packages/tal› and `bunx tsc --noEmit -p packages/tal›. Fakes are hand-written: a
MediaRecorder, transports, a chat client, an applet host.

See `docs/wiring.md› for the edits owed in the app, the server and the host.
