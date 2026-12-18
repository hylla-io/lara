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
`LEAN_PATH` in the project folder. Lake does not run inside the sandbox: `lake env`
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

Lean source can run code: `#eval`, `run_cmd` and `initialize` have full IO. Two
things stand against that.

- **The sandbox is the wall.** On macOS every check runs under `sandbox-exec` with
  [`src/fundera/lean_sandbox.sb`](src/fundera/lean_sandbox.sb). It starts from
  `(deny default)` and allows only: what dyld needs to load a program, read of
  `/dev/urandom`, the `hw.ncpu` sysctl, read of the toolchain folder and of the
  Lake project, read and write only inside the request's own temporary folder, and
  running only the toolchain's `lean`. It does not import Apple's `system.sb`, which
  allows lookup of any XPC service and of about twenty system services. It denies
  system services (`mach-lookup`) and the network outright as well. Where there is
  no `sandbox-exec` (not macOS) the endpoint answers 501 unless fundera was started
  with `--lean-unsandboxed`.
- **The text filter is a seat belt** ([`src/fundera/lean_filter.py`](src/fundera/lean_filter.py)).
  Source that holds `#eval`, `#exit`, `run_cmd`, `run_elab`, `run_meta`, `run_tac`,
  `initialize`, `builtin_initialize`, `elab`, `elab_rules`, `macro`, `macro_rules`,
  `syntax`, `declare_syntax_cat`, an elaborator or tactic attribute (`@[tactic …]`,
  `@[command_elab …]`, …), the word `IO`, `EIO` or `BaseIO` (so `open IO in` and
  `IO.FS` too), `unsafe…`, `extern` or `implemented_by` is refused (422) unless the
  request sets `"allow_eval": true` and fundera was started with `--lean-allow-eval`.
  The filter is easy to get around (another spelling, a name built at run time) and
  also refuses harmless text such as these words in a comment. It is never the
  protection on its own.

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
`lean_filter.py`, `lean_goal.py`, `lean_sandbox.sb`, `app.py` (request handling),
`wire.py` (HTTP reading against a deadline), `server.py` (admission and the
listening socket), `__main__.py`. Tests are in `tests/` and use hand-written fakes
for the worker pool, the programs Lean runs, and sockets with a clock.
