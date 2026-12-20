# Wiring tal into Lära: the edits owed

Not wired. This is what the page, the server and the host need so the mic button works. Nothing
here is built yet outside `packages/tal›.

## 0. The workspace

`packages/tal› is found by the root's `packages/*›. When an app first lists `"tal": "workspace:*"›,
run `bun install› once so `bun.lock› gets the workspace entry (orch's step; tal does not edit the
lockfile). tal has no dependencies.

## 1. lara-sida (the page)

**The mic button.** A new view, say `apps/lara-sida/src/speech-button.ts›, holds one `Mic› and runs
`step(mic, event, config)›; it carries out each effect and renders `view(mic, config)›.

- Effects: `ask-permission› and `start-capture› call `capture.start()›; `stop-and-send› calls
  `capture.stop()› then `transcribe(...)› (or the server route, below) and sends `transcribed› or
  `transcribe-failed›; `fix› runs the fixer and sends `fixed› (with `kept› when `runFix› kept the
  raw text) or `fix-failed›; `cancel-capture› and `cancel-work› call `capture.cancel()› and abort
  the call's `AbortController›; `insert› puts the text at the caret; `focus-text-field› focuses
  the field so the keyboard, and its mic key, shows.
- While listening, on each animation frame: `capture.sample()› → a `tick› event. Stop the loop on
  any other phase.
- Config: `disclosure› is `listener.sendsTo› plus, when a fixer runs, `fixer.sendsTo›;
  `estimate› is `turnCost(listener, fixer, settings.maxSeconds, prompt.length).words› ("about
  $0.0009 for 2 minutes"). Both are said once, the first time.
- Access (Rule Zero): a real `<button>› with `view().label› as its name and `aria-pressed› in tap
  mode; the status in a polite `role="status"› region; `aria-busy› while sending or fixing; Escape
  cancels; Space or Enter toggles; push-to-talk also by holding Space (keydown, keyup). The level
  meter is `aria-hidden› and still under `prefers-reduced-motion›. A 44 by 44 point target.
- Where: in the tutor sheet beside the question box (`note-ask.ts›, `note-tutor.ts›,
  `tutor-page.ts›) and in every text box (the canvas's text cards, `canvas-text.ts›).
- Context: when `settings.sendContext›, `pageTerms(pageText)› of the page in view (plain text
  with its LaTeX). Its `prompt› goes to a listener that takes one; its `keyterms› go with the
  `keywords› fixer; its `terms› go to a chat or harness fixer. Context off: nothing of the page
  is sent.
- Apple dictation: no recording. The button focuses the field and says "Tap the microphone key on
  the keyboard and speak." No web event says dictation ended, so keep the field's text at focus,
  and when the person taps the button again (or the field loses focus) send `dictated› with the
  inserted part; with a fixer, the fix replaces only that part. Unchecked: whether iOS marks
  dictated input with its own `inputType›.
- Capture: `mediaRecorderCapture› with real deps: `navigator.mediaDevices?.getUserMedia›
  (absent: `getUserMedia› left out, so the result is "not available" and only Apple dictation is
  offered), `MediaRecorder.isTypeSupported›, `new MediaRecorder(stream, options)›,
  `performance.now›, and an `AnalyserNode› meter (RMS of the time-domain data, 0 to 1).

**Settings › Speech** (`settings-page.ts›, `settings-data.ts›). The owner's settings, checked by
`readSettings›. For each listener in `LISTENERS› plus custom: its name, `needs›, `sendsTo›, the
price ("$0.00045 a minute"), and `listenerAvailability(spec, env)›: a choice that cannot run here
shows its reason and stays choosable (the device may be away from the Mac now). For each fixer the
same, with `fixerCost(spec, seconds, contextChars)› for the current page's prompt length, so the
cost of sending context shows. `turnCost› for the whole choice. Apple dictation is always first and
has no remove control. Also: language (two letters or "detect"), send the page's terms (with one
sentence of what that sends), the longest recording, hold or tap. A custom listener: base, model,
shape, takes a prompt, key terms field, price a minute (optional; unknown is said so).

**The environment** (`SpeechEnv›): `macReachable› and `macKeys› and `harness› from
`GET /api/speech› below; `deviceConnections› from `appletHost.connections.list()› inside the
applet; `audioCapture› true when `getUserMedia› exists (or a host bridge does); `chatModels› from
the app's model list.

**Routes from the page.** `route.via›:

- `"mac"›: post the recording to `/api/speech/transcribe›; the Mac holds the key.
- `"device"›: JSON base64 shape through uttag's `connectionTransport({host: appletHost.connections,
  events: window, connection})› with `maxBodyBytes: CONNECTION_BODY_BYTES›; multipart through tal's
  `connectionUpload(appletHost.connections, connection)›. The chat fixer through the device's
  existing chat client (`device-models.ts›, `device-tutor.ts›), which is an uttag Model and fits
  `ChatClient›.
- `"system"›: Apple dictation, nothing sent by tal.

Write one `SpeechLedgerEntry› a turn (`speechEntry›) where the page keeps its spend, or send it to
the server with the turn.

## 2. lara-server (the Mac)

- `GET /api/speech›: `{macKeys: ["openrouter", "openai", ...], harness: boolean, chatModels,
  today: SpeechTotals, cap: DailyCap}›. Key names only: which providers have a key in the
  environment (`OPENROUTER_API_KEY›, `OPENAI_API_KEY›), never a value.
- `POST /api/speech/transcribe›: a `multipart/form-data› body from the page's `FormData›: `file›
  (the recording), `seconds›, `language›?, `terms›? (a JSON array of strings). The server reads the
  owner's stored speech settings (`readSettings›), refuses a listener that is Apple dictation,
  checks `withinCap(speechTotals(today), cap, seconds, listenerCost(...).usd)›, builds the call with
  `transcribe(...)› over uttag's `fetchTransport› (JSON shape) or tal's `fetchUpload› (multipart),
  the key read from the environment at the call, and answers `TranscribeResult›. It records a
  `SpeechLedgerEntry› to `data/ledger-speech.jsonl› and `listenCallEntry(...)› to the spend ledger
  so `spend.ts›'s cost views count it. A route-level body limit of 26 MB (the provider's 25 MB plus
  fields); the socket's `maxRequestBodySize› (32 MiB plus 1 KiB) already allows it. Host, Origin
  and content type checked as for every other write.
- `POST /api/speech/fix›: `{raw, terms, language}› → `FixOutcome›, through `runFix› with an uttag
  Model: the Claude Code adapter for `harness› (price `{per: "subscription"}›), an
  OpenAI-compatible one for `chat›. The model's own ledger records the call (tag `speech-fix›).
- The daily cap: `speech.dailySeconds› and `speech.dailyUsd› in `lara.local.json› (absent: no
  cap), read by the route; the day is the Mac's local day.

## 3. The device path: what BRIDGE.md allows for audio

Read from `zephium/crates/zephium-applet/src/BRIDGE.md›, `connections.request›:

- The body may be a string, a `Uint8Array›, an `ArrayBuffer›, a view, a `Blob›, or `bodyBase64›;
  at most **13 MiB**. So **both shapes fit**: multipart as a `Uint8Array› body with
  `content-type: multipart/form-data; boundary=…› (`content-type› is an allowed header, at most
  256 printable ASCII characters; tal's boundary is 31), and JSON base64 as a string body.
- Headers: only `content-type›, `accept›, `openai-organization›, `openai-project›, `openai-beta›,
  `http-referer›, `x-title›. The host adds `Authorization›; the page never sees the key.
- Size: multipart carries up to about 13 MB of audio; JSON base64 about 9.75 MB (4/3 growth). At
  a typical 64 kb/s AAC (unchecked for Safari's default) that is over 20 minutes either way, so the
  provider's 60-second work limit and `maxSeconds› (at most 600) bind first, not the bridge.
- The answer: at most 16 MiB, within 300 seconds, `retry-after› passed on. 30 requests at once,
  one a second after that.
- Daily caps count a request when admitted, and tokens from the answer's `usage.total_tokens›.
  OpenRouter's transcription answer carries `total_tokens›, so speech uses the connection's token
  cap too. Settings should say so.
- uttag's `ConnectionHost› types the body as a string only; for multipart pass
  `appletHost.connections› to tal's `connectionUpload› directly (its `ConnectionUploadHost› takes
  a `Uint8Array›).
- Recommended: JSON base64 through uttag's `connectionTransport› for the OpenRouter listeners (one
  transport for chat and speech), multipart through `connectionUpload› for OpenAI and multipart
  custom listeners.

## 4. What to ask the host's builder

1. Inside the applet's WKWebView with its custom scheme: is the page a secure context, and are
   `navigator.mediaDevices.getUserMedia› and `MediaRecorder› there? Does the host have
   `NSMicrophoneUsageDescription› and answer the web view's media-capture permission request
   (`WKUIDelegate›, `requestMediaCapturePermissionFor›) by asking the person?
2. If not: a host audio bridge in the shape of tal's `HostAudioBridge› (`start({maxSeconds})›,
   `sample()›, `stop()› → `{bodyBase64, mediaType, seconds}›, `cancel()›), recording AAC in
   `audio/mp4›, with the system's recording indicator and a hard stop at `maxSeconds›.
3. A check that `connections.request› sends a `Uint8Array› multipart body byte for byte (no
   re-encoding) with the page's `content-type› boundary.
4. Whether speech should count against a connection's token cap, or have a cap of its own in
   seconds.
