# fundera

fundera (Swedish: to ponder) is the math service on this Mac. It does computer
algebra with SymPy over a small HTTP JSON interface, and it has a door for the
Lean 4 proof assistant with mathlib.

## Run

```sh
cd services/fundera
uv sync
export FUNDERA_SECRET="$(openssl rand -hex 32)"   # required, at least 32 characters
uv run python -m fundera            # http://127.0.0.1:8791
uv run python -m fundera --port 9000 --workers 4 --timeout 20
uv run pytest
```

It binds 127.0.0.1. A `--host` that is not a loopback address is refused unless you
also pass `--allow-non-loopback` and a secret is set; then it prints one warning line.

## Safety

- **Secret.** fundera does not start without `FUNDERA_SECRET` (at least 32
  characters). Every request must carry it in `X-Fundera-Secret`. It is never logged
  and never in an error message. `--insecure-no-secret` starts without one, and then
  `/lean/check` is off (403).
- **Browsers.** A web page can make a browser send requests to 127.0.0.1. So every
  POST must have `Content-Type: application/json` (a page cannot send that without a
  preflight), a preflight `OPTIONS` is refused, a request with an `Origin` header is
  refused unless the origin was given with `--allow-origin` (repeatable; default
  none), and the `Host` header must be `127.0.0.1:<port>`, `localhost:<port>` or
  `[::1]:<port>` (against DNS rebinding).

| Setting | Meaning | Default |
| --- | --- | --- |
| `FUNDERA_SECRET` | required; every request needs the header `X-Fundera-Secret` with this value; it is never logged | none: refuses to start |
| `--insecure-no-secret` | start with no secret; `/lean/check` is off | off |
| `--allow-origin` | a browser origin allowed to call (repeatable) | none |
| `--allow-non-loopback` | allow a non-loopback `--host` (needs a secret) | off |
| `--wait` | seconds a math request waits for a free worker, then 503 | 5 |
| `--max-connections` | requests with the secret served at once; one more gets 503 | 16 |
| `--pending-connections` | connections still sending their headers; when full, the oldest is dropped | 8 |
| `--head-timeout` | seconds, in total, for the request line and headers | 2 |
| `--request-timeout` | seconds, in total, for the body of a request with the secret (old name `--socket-timeout`) | 15 |
| `--worker-memory-mb` | address-space cap per math worker (enforced on Linux only) | 2048 |
| `--lean-allow-eval` | let a request with `"allow_eval": true` past the Lean text filter | off |
| `--lean-unsandboxed` | run Lean without a sandbox where `sandbox-exec` is missing | off |
| `--lean-queue` | Lean checks that may wait while one runs; more get 503 | 4 |
| `FUNDERA_WORKERS` / `--workers` | worker processes for math | 2 |
| `FUNDERA_TIMEOUT` / `--timeout` | seconds per math request; the worker is killed and replaced after it | 10 |
| `FUNDERA_LEAN_PROJECT` | a Lake project with mathlib; lean runs with its `LEAN_PATH` | unset |
| `FUNDERA_LEAN_TIMEOUT` | seconds per Lean check | 60 |

At start, fundera checks `theorem fundera_warm : True` once in the background (time limit 300 s), so
Mathlib is loaded before the first real check; `/health` shows `lean.warm`: `"warming"`, `"ready"` or
`"failed"`. A check that runs past its limit starts the warm-up again. `/lean/check-statement`
answers `verdict`: `"elaborates"`, `"refused"` (errors in the statement), `"timed-out"` or `"none"`
(Lean ran but said nothing of the statement: an import it could not load, an abort on its memory
limit); with `"none"`, `problem` says why in plain words and Lean's own words go to the service's log.

## Input

Every math field is text in **SymPy syntax** (default) or **LaTeX** (`"syntax": "latex"`,
parsed by SymPy's Lark grammar). SymPy text is never run as Python: it may hold
numbers, names, `+ - * / ** ^ ( ) , !` and one `=` for an equation. Names on the
allow-list (`sin`, `log`, `ln`, `sqrt`, `exp`, `Abs`, `gamma`, `Integral`, `Sum`, `pi`,
`E`, `I`, `oo`, ...) are functions and constants; any other name is a symbol, or an
undefined function when called. Text is at most 2000 characters, a body at most
256 kB.

Results come as `{"sympy": "...", "latex": "..."}`. Errors are `{"error": "..."}` with
400 (not JSON), 401 (secret), 403 (origin, preflight, or Lean off), 404, 405, 413
(too large), 415 (not `application/json`), 421 (wrong `Host`), 422 (bad input,
refused Lean words, or SymPy could not compute), 408 (too slow to send the request), 411 (chunked body), 431 (headers too large), 501 (Lean or its sandbox absent),
503 (busy: no free worker in time, or a full queue) or 504 (time limit).

Every example below also needs `-H 'Content-Type: application/json'` and
`-H "X-Fundera-Secret: $FUNDERA_SECRET"` (left out for space).

## Endpoints

```sh
curl -s localhost:8791/health
# {"status":"ok","python":"3.13.18","sympy":"1.14.0","lean":{"lean":{"found":false,"version":null},...}}

curl -s localhost:8791/simplify  -d '{"expr":"sin(x)^2 + cos(x)^2"}'          # 1
curl -s localhost:8791/expand    -d '{"expr":"(x+1)**3"}'
curl -s localhost:8791/factor    -d '{"expr":"\\frac{x^2-1}{2}","syntax":"latex"}'
curl -s localhost:8791/diff      -d '{"expr":"x**3*y","var":"x","order":2}'   # 6*x*y
curl -s localhost:8791/integrate -d '{"expr":"x**2","var":"x","lower":0,"upper":1}'  # 1/3; omit bounds for indefinite
curl -s localhost:8791/solve     -d '{"expr":"x**2 = 4","domain":"real"}'      # {-2, 2}, plus a "solutions" list
curl -s localhost:8791/limit     -d '{"expr":"sin(x)/x","point":0,"dir":"+-"}' # 1
curl -s localhost:8791/series    -d '{"expr":"exp(x)","point":0,"order":4}'
curl -s localhost:8791/evaluate  -d '{"expr":"sqrt(x)","subs":{"x":"2"},"precision":50}'
curl -s localhost:8791/equal     -d '{"a":"sqrt(x**2)","b":"x","seed":3}'
# {"verdict":"not-equal","method":"numeric","counterexample":{"point":{"x":"-1.572212"},...}}
curl -s localhost:8791/check-steps -d '{"steps":["x**2 = 4","x = 2"]}'
# first_failure 1: "x = -2 solves only the earlier equation"
curl -s localhost:8791/plot-data -d '{"expr":"sqrt(x)","var":"x","start":-1,"end":1,"samples":5}'
# points [[x, y], ...]; y is null where the value is not real and finite
curl -s localhost:8791/lean/check -d '{"source":"theorem t : 1 + 1 = 2 := by rfl"}'
# {"checked":true,"messages":[],"uses_sorry":false,"timed_out":false,"sandboxed":true,"network_denied":true}
curl -s localhost:8791/lean/goal -d '{"source":"theorem t (a b : Nat) (h : a = b) : b = a := by\n  sorry"}'
# {..., "goals":[{"line":2,"column":2,"goal":"a b : Nat\nh : a = b\n⊢ b = a"}], "messages":[...]}
```

`/equal` simplifies the difference first ("method": "symbolic"). If that does not
decide, it compares both sides at seeded random real points in [-3, 3]. A
difference found there is confirmed at 60 digits and returned as a
counterexample. Agreement at every point gives "equal" with "method": "numeric":
strong evidence, not a proof. "unknown" means no point could be evaluated.

`/check-steps` checks each consecutive pair as an equivalence. Expressions use
`/equal`. Equations are equivalent when one is a nonzero constant times the
other, or, with one variable, when both have the same solution set; a solution of
only one side is the counterexample. `first_failure` is the index of the first
step that does not follow.

## Lean

`/lean/check` writes the source to `Check.lean` in a fresh temporary folder,
runs the toolchain's `lean --json` on it, removes the folder, and returns the
messages (line 1-based, column 0-based, as Lean reports them). The source never goes
on a command line. With `FUNDERA_LEAN_PROJECT`, fundera asks
`lake env printenv LEAN_PATH` once, outside the sandbox, and runs lean with that
`LEAN_PATH` in the request's own folder. Lake does not run inside the sandbox: `lake env`
there starts `git`, which the sandbox refuses.

`/lean/goal` shows a learner what remains to prove. The caller puts `sorry` where
the goal is wanted (as a tactic or as a term; several are fine). Lean itself reports
only "declaration uses `sorry`". So fundera adds two lines after the imports:

```lean
macro_rules | `(tactic| sorry) => `(tactic| (trace_state; exact @sorryAx _ false))
macro_rules | `(sorry) => `((by trace_state; exact @sorryAx _ false))
```

The newest macro rule is tried first, so each `sorry` prints its goals with
`trace_state` at its own position, then closes the goal as `sorry` did. The answer is
the `/lean/check` answer plus `"goals": [{"line", "column", "goal"}]`, one for each
`sorry` that had a goal, with lines as in the caller's source. Messages at a `sorry`
move from `messages` to `goals`. Source with no `sorry` gets 422. Every word
`sorry` counts, also one in a comment, which then simply has no goal. Tried with
Lean 4.37.1 (core) and with mathlib on 4.37.0: tactic and term sorries, after
`import Mathlib.Tactic`, gave `a b : ℕ\nh : a ≤ b\n⊢ a * 2 ≤ b * 2` and
`x : ℝ\n⊢ x ^ 2 ≥ 0`.

### Statements: check, skeleton, try

Three routes turn a piece of handwriting into a Lean statement. No model runs in
fundera: the caller's model may improve what the rules build.

```sh
curl -s localhost:8791/lean/check-statement -d '{"lean":"theorem sq (x : ℝ) : x ^ 2 ≥ 0"}'
# {"elaborates":true,"errors":[],"statement":"theorem sq (x : ℝ) : x ^ 2 ≥ 0","proposition":"∀ (x : ℝ), x ^ 2 ≥ 0",...}
curl -s localhost:8791/lean/skeleton -d '{"latex":"(a+b)^2 = a^2 + 2ab + b^2","kind":"identity"}'
# {"method":"by rule","lean":"theorem identity (a b : ℝ) : (a + b) ^ 2 = a ^ 2 + 2 * a * b + b ^ 2","assumptions":["a : ℝ (guessed: ...)",...],"unsupported":[],...}
curl -s localhost:8791/lean/try -d '{"lean":"theorem identity (a b : ℝ) : (a + b) ^ 2 = a ^ 2 + 2 * a * b + b ^ 2"}'
# {..., "closed_by":["ring","linarith","nlinarith"], "checked_by":"checked by Lean: ring"}
```

- `/lean/check-statement` takes `lean`: a header without a proof (`theorem name
  binders : type`, `lemma`, `example`) or a bare proposition, and optional
  `imports` (default `["Mathlib"]`; Mathlib, Batteries, Std, Init, Aesop, Qq or
  Plausible modules) and `open` (namespaces; `Lean`, `IO`, `System` and the like are
  refused). `:=` is refused. The text must be one term: binders and a type, or a
  proposition, and nothing else (see "Statements are one term" below). fundera writes the
  file: the imports, `autoImplicit` off (else an unknown name such as `foo` quietly
  becomes a variable), the statement under an internal name with `:= by sorry`, and
  two `#check` lines, whose output is the pretty-printed `statement`, `signature`
  and `proposition`. `errors` and `warnings` carry lines and columns in the
  caller's text (1-based lines, 0-based columns); an error after it (an unclosed
  bracket, say) has `line: null`. Same sandbox, filter, gate, time and memory caps
  as `/lean/check`.
  With `"truth": true` and a statement that elaborates, a second Lean run tries to
  decide it, and the answer gains `truth` (`null` when it does not elaborate):
  `{verdict, by, reason, tried, negation_tried, tactics, negation, heartbeats_per_tactic}`.
  Every tactic of the `/lean/try` list is tried on the statement as stated; for a
  closed statement (a bare proposition, or a header with no binders before its colon)
  each is also tried on `¬ (P)`, with no `intros`. `verdict` is `proved` (a copy of P
  closed, standard axioms only), `refuted` (a copy of `¬ (P)` closed the same way) or
  `unknown` (neither, both, a time-out, or Lean busy); `by` names the first closing
  tactic. A statement with free variables (`theorem t (x : ℝ) : …`) is tried as stated
  only. Why these tactics: `decide` and `omega` settle closed and linear ℕ/ℤ facts,
  `norm_num` and `simp` evaluate numeric (in)equalities over ℝ and ℚ and their negations,
  `ring` identities, `linarith` / `nlinarith` / `positivity` order facts such as
  `x ^ 2 ≥ 0`, `rfl` definitional ones. `native_decide` is left out: it trusts compiled
  code (the `Lean.ofReduceBool` axiom), which the axiom check would refuse anyway.
  Measured warm on this Mac, both runs together: `2 + 2 = 4` proved by `rfl` in 14.6 s (the
  first check after warm-up), `2 + 2 = 5` refuted by `norm_num` 8.3 s, `∀ x : ℝ, x ^ 2 ≥ 0`
  proved by `nlinarith` 25.9 s, a Goldbach-shaped statement unknown 6.2 s.
- `/lean/skeleton` takes `latex` or `sympy` (fundera's SymPy syntax, with
  `= < > <= >= !=`), `kind` (`equation`, `inequality`, `identity`,
  `definition`, `claim`), optional `variables` (`[{name, type}]`, type one of
  ℕ ℤ ℚ ℝ ℂ or Nat Int Rat Real Complex) and `name`. It runs no Lean; it runs in a
  math worker with the math time limit. The rules cover numbers, variables (with
  subscripts, primes and Greek letters), `+ - * / ^`, implicit products,
  `\frac`, `\sqrt`, `|x|`, `\sin \cos \tan \exp \ln`, `\pi`,
  `\mathrm{e}` and chains such as `0 < x \le 1`. Anything else (`\int`, `\sum`,
  `\log` with no base, `\sin 2x` without parentheses, ...) comes back in
  `unsupported` with `lean: null`; nothing is guessed. Types are guessed (ℝ; ℕ for a
  variable that is only an exponent) and listed in `variables` and `assumptions`.
  `notes` say where Lean's meaning differs (`x / 0 = 0`, `Real.sqrt` of a negative
  is 0, ℕ subtraction stops at 0, `e` read as a variable). An equation becomes a
  `Prop`-valued `def`; a definition a `noncomputable def`. LaTeX is read by a
  parser of fundera's own: SymPy's reads `x + x = 2x` as `True`.
- `/lean/try` takes `lean`, `imports`, `open` as above and optional `tactics`
  (a subset of `rfl norm_num simp ring linarith nlinarith positivity decide omega`).
  One Lean run checks the statement with `sorry`, then one copy per tactic, each
  `set_option maxHeartbeats 100000 in`, `intros` and the tactic alone, then
  `#print axioms`. A tactic closes the goal only if its copy has no error and uses
  no axiom beyond `propext`, `Classical.choice` and `Quot.sound`, so a `sorry`
  inside the statement is never reported as proved.

Measured with `import Mathlib` under the sandbox on this Mac: the first statement
check after fundera starts takes about 31 to 33 s (of which `lake env` is about
1.4 s), later ones about 3 s; `/lean/try` with all nine tactics on a two-variable
identity about 3 s warm. The tests that really run Lean are in
`tests/test_lean_real.py`: they run only with `FUNDERA_REAL_LEAN=1` and the
mathlib build present, and skip with the reason otherwise.

Lean source can run code: `#eval`, `run_cmd` and `initialize` have full IO. Two
things stand against that.

- **The sandbox is the wall.** On macOS every check runs under `sandbox-exec` with
  [`src/fundera/lean_sandbox.sb`](src/fundera/lean_sandbox.sb). It starts from
  `(deny default)` and allows only: what dyld needs to load a program, read of
  `/dev/urandom`, the `hw.ncpu` sysctl, running only the toolchain's `lean`, and
  reading exactly these files:
  - the toolchain's `bin/lean` and its `lib` folder (the libraries lean links and the
    core `.olean` files); not its `src`, `include` or `share`;
  - each build folder on the project's `LEAN_PATH` (`.lake/build/lib/lean` of every
    package: `.olean`, `.ilean`, `.ir` and trace files, the built modules an import
    loads); fundera refuses to run when `LEAN_PATH` names anything else;
  - `Check.lean`, the one file fundera wrote in the request's fresh folder.

  Nothing is writable. Not readable: the project's `lean-toolchain`, `lakefile.toml`,
  `lake-manifest.json`, every package's `.lean` sources, other files in the work
  folder, fundera's own code, and the rest of the disk. Folder metadata (not contents)
  of the parents of these paths is readable, since lean resolves real paths. It does not import Apple's `system.sb`, which
  allows lookup of any XPC service and of about twenty system services. It denies
  system services (`mach-lookup`) and the network outright as well. Where there is
  no `sandbox-exec` (not macOS) the endpoint answers 501 unless fundera was started
  with `--lean-unsandboxed`.
- **The text filter is a seat belt** ([`src/fundera/lean_filter.py`](src/fundera/lean_filter.py)).
  It reads the text through [`src/fundera/lean_lex.py`](src/fundera/lean_lex.py), the
  same tokeniser and the same list of code words as the statement routes, so the two
  cannot drift. Unless the request sets `"allow_eval": true` and fundera was started
  with `--lean-allow-eval`, it refuses (422) every way we know to run code while Lean
  elaborates the file: `elab`, `elab_rules`, `macro`, `macro_rules`, `syntax`,
  `declare_syntax_cat`, `initialize`, `builtin_initialize`, `run_cmd`, `run_elab`,
  `run_meta`, `run_tac`, `simproc`, `include_str`, `include_bytes`, `by_elab`,
  `eval%`, `#eval` (and `#eval!`), `#exit`, `#guard`, `IO`, `EIO`, `BaseIO`,
  `extern`, `implemented_by`, `native_decide`, `decide +native`, names starting
  `unsafe` or `builtin_`, and an attribute (`@[…]` or `attribute […]`) that hands a
  definition to the elaborator, parser, printer, simp or a tactic (`command_elab`,
  `term_elab`, `macro`, `tactic`, `init`, `delab`, `simproc`, `norm_num`, any
  `…_elab` or `…_parser`, `builtin_…`). `attribute [simp] f`,
  `local attribute [simp] f` and `@[elab_as_elim]` pass. Words count as whole tokens,
  in the text and in its comment-free form (raw strings and character literals open no
  comment), each also with `«»` dropped, zero-width characters dropped and NFKC
  folded; an invisible character anywhere, and a look-alike letter (Cyrillic,
  fullwidth, …) outside a comment, are refused too. These words in a comment are
  refused as well. It is never the protection on its own.
- **Kernel-heavy terms are bounded only by the time and memory limits.** A proof such as
  `by decide` on a large instance, a deep `rfl`, or `set_option maxHeartbeats 0 in`
  (allowed on `/lean/check` and `/lean/goal`) runs until one of these stops it:
  `FUNDERA_LEAN_TIMEOUT` (60 seconds by default; lean is killed and the answer says
  `timed_out`) and `--memory=4096` (MB), which Lean checks itself and the OS does not
  enforce. One check runs at a time, so a heavy term holds the Lean slot for at most
  that long. There is no other bound.

### Statements are one term

`/lean/check-statement` and `/lean/try` take only a term. Before Lean runs,
[`src/fundera/lean_term.py`](src/fundera/lean_term.py) reads the text as Lean's
lexer does (comments blanked, `«quoted»` names unquoted, and once more after NFKC
folding) and refuses, as whole tokens: commands and the words that start them (`#eval`,
`#print`, `#check`, `run_cmd`, `initialize`, `macro`, `syntax`, `elab`, `open`,
`import`, `set_option`, `attribute`, `theorem`, ...), `include_str`,
`include_bytes`, `by_elab`, a name glued to `%` (`eval%`, `decl_name%`), `by`
(a tactic block of the caller's own), `IO`, `System`, `FilePath`, `Lean`,
`unsafe…`, `extern`, `implemented_by`, attributes, quotations, string and character
literals, unbalanced brackets, an unclosed comment, and any character outside ASCII
and the mathematical Unicode blocks (no Cyrillic or fullwidth look-alikes, no
invisible or direction marks). `IsOpen` and `Polynomial.eval` pass: only whole
tokens count. A bare proposition is written inside parentheses of fundera's own, and
the file holds none of the caller's comments.

So `/lean/try` runs only fundera's tactics, each under its own
`set_option maxHeartbeats 100000 in`: a caller's `set_option maxHeartbeats 0 in`
inside a `by` block is refused before Lean starts. Lean's time limit and
`--memory` stay. The answers send back no string literal's content: any string in
Lean's output (which cannot come from the caller) is shown as `"…"`.

The reviewer's attack, `example : (include_str "<project>/lean-toolchain" : String) =
include_str "/etc/hosts"`, now gets 422 on both routes. Sent to `/lean/check` with
the filter switched off, Lean answers "operation not permitted (error code: 1) file:
<project>/lean-toolchain". `tests/test_lean_real.py` holds both as real-Lean tests.

### How the sandbox rules were found

Each rule was found by running the real lean (4.37.1, and 4.37.0 with mathlib)
under a profile without it. The check was a file with `import Lean`, a `simp`
proof, a wrong `rfl` and `#eval IO.println`.

| Left out | What happened |
| --- | --- |
| `(import "dyld-support.sb")` | exit 134, no output: lean does not load |
| `/dev/urandom` read | "operation not permitted … file: /dev/urandom" |
| `sysctl-read` | "INTERNAL PANIC: IO.Promise.new called before the task manager is running" |
| any sysctl but `hw.ncpu` | each alone failed; `hw.ncpu` alone works |
| `system.sb`, `/usr/lib` and `/System` reads, `/dev/null`, `/etc` metadata | no change: lean does not need them |
| every `mach-lookup` | no change: lean looks up no system service, also with mathlib |

The denials were checked with a small C program put in a fake toolchain folder as
`bin/lean` and run under the profile. Under the old profile (with `system.sb`) it
reached `com.apple.system.opendirectoryd.libinfo` and `com.apple.cfprefsd.daemon`
and could read the user database. Under this one every `bootstrap_look_up` fails
(1100), TCP to 127.0.0.1 and to the internet and a UDP send all get "operation not
permitted", and `getpwuid` finds nothing. A deny rule with no filter does not beat
`system.sb`'s filtered allows; that is why the denies carry empty-prefix filters.

Through the server, with `--lean-allow-eval` and `"allow_eval": true`: `#eval` that
writes a file outside the request folder, starts `/usr/bin/touch`, reads a file in
another temporary folder, or reads a file made for the purpose in the home folder,
and `open IO in elab …` that writes a file, each got "operation not permitted", and
no file appeared. Without the switches all of them got 422 from the filter.
Mathlib checks (`import Mathlib.Tactic`, `ring`) pass under the profile.

The narrowed reads (toolchain `bin/lean` and `lib`, the `LEAN_PATH` build folders,
`Check.lean` alone, no writes) were checked on Lean 4.37.0 with `import Lean` and with
`import Mathlib`: both load, and `include_str` of the project's `lean-toolchain`,
`lakefile.toml`, `lake-manifest.json`, mathlib's `Mathlib.lean`, the toolchain's
`include/lean/lean.h`, fundera's `lean.py`, a neighbour in the work folder and
`/etc/hosts` each got "operation not permitted", as did the `#eval` writes, the
`touch` and the `elab` above (`tests/test_lean_real.py`).

Only one check runs at a time. At most `--lean-queue` wait, each for at most twice
`FUNDERA_LEAN_TIMEOUT`; more get 503. Lean gets `--memory=4096` (MB), a limit Lean
checks itself, not one the OS enforces.

When `lean` is not on PATH the endpoint answers 501. To add Lean:

1. Install the toolchain manager elan: `brew install elan-init`, then
   `elan default stable` (or the script at https://github.com/leanprover/elan).
2. Make a Lake project with mathlib:
   `lake +leanprover-community/mathlib4:lean-toolchain new fundera-math math`, then
   `lake exe cache get` in it. Mathlib and its prebuilt files are a download of
   several gigabytes.
3. Set `FUNDERA_LEAN_PROJECT` to that folder and restart fundera.
   `GET /health` shows the lean and lake versions it found.

## Limits

- Every connection must send its request line and headers within `--head-timeout`
  seconds in total (408 after), however it paces its bytes. Until then it is in a
  pending pool of `--pending-connections`; when that pool is full, the oldest
  pending connection is dropped. An honest client sends its headers at once, so a
  flood of silent or slow connections cannot keep it out.
- The secret, Host and Origin are checked as soon as the headers are in. A request
  that fails is answered (401, 403, 421) without its body being read, and never
  takes a served slot. Only a request that passes is counted against
  `--max-connections`; the next one gets 503. Its body must arrive within
  `--request-timeout` seconds in total. Each connection serves one request and is
  closed.
- The listen queue holds 128 connections not yet accepted (macOS caps it there).
  Tried by hand on a free port: 16 and 60 connections each sending one byte a
  second did not stop a client with the secret (every one of its requests got 200);
  bursts of 16 and 100 connects all got 200; a burst of 200 at once got 11 resets.
  Without the secret, anyone on this Mac can still keep the pending pool busy and
  use CPU; the pool only bounds the threads that costs.
- `/health` finds the lean and lake versions once, at start.
- A math request waits at most `--wait` seconds for a free worker (503), then at
  most `--timeout` seconds to compute (504; the worker is killed and replaced).
- Memory: each math worker caps its address space with `RLIMIT_AS`. Linux enforces
  that. **macOS does not**: it refuses to set the limit, and has no other per-process
  memory cap, so on a Mac a worker's memory is bounded only by the time limit. The
  server logs a note at start when the cap is not enforced.

## Layout

`src/fundera/`: `parsing.py` (restricted parser), `ops.py` (operations),
`equality.py`, `steps.py`, `plot.py`, `engine.py` (worker processes and the time
limit), `limits.py` (slots, queues, the memory cap), `lean.py` and
`lean_filter.py`, `lean_lex.py` (the one tokeniser of both filters), `lean_goal.py`, `lean_statement.py` (check-statement and try), `lean_term.py` (the one-term allow-list), `lean_skeleton.py` (the rules), `lean_sandbox.sb`, `app.py` (request handling),
`wire.py` (HTTP reading against a deadline), `server.py` (admission and the
listening socket), `__main__.py`. Tests are in `tests/` and use hand-written fakes
for the worker pool, the programs Lean runs, and sockets with a clock.
