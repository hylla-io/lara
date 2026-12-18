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
| `--max-connections` | connections served at once; one more gets 503 | 16 |
| `--socket-timeout` | seconds one read or write on a connection may stall | 15 |
| `--worker-memory-mb` | address-space cap per math worker (enforced on Linux only) | 2048 |
| `--lean-allow-eval` | let a request with `"allow_eval": true` past the Lean text filter | off |
| `--lean-unsandboxed` | run Lean without a sandbox where `sandbox-exec` is missing | off |
| `--lean-queue` | Lean checks that may wait while one runs; more get 503 | 4 |
| `FUNDERA_WORKERS` / `--workers` | worker processes for math | 2 |
| `FUNDERA_TIMEOUT` / `--timeout` | seconds per math request; the worker is killed and replaced after it | 10 |
| `FUNDERA_LEAN_PROJECT` | a Lake project with mathlib; checks run with `lake env lean` in it | unset |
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
refused Lean words, or SymPy could not compute), 501 (Lean or its sandbox absent),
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
runs the toolchain's `lean --json` on it (or `lake env lean --json` inside
`FUNDERA_LEAN_PROJECT`), removes the folder, and returns the messages (line 1-based,
column 0-based, as Lean reports them). The source never goes on a command line.

Lean source can run code: `#eval`, `run_cmd` and `initialize` have full IO. Two
things stand against that.

- **The sandbox is the wall.** On macOS every check runs under `sandbox-exec` with
  [`src/fundera/lean_sandbox.sb`](src/fundera/lean_sandbox.sb). It starts from
  `(deny default)` and allows only: Apple's base `system.sb` (system libraries), read
  of the toolchain folder and of the Lake project, read and write only inside the
  request's own temporary folder, and running only the toolchain's `lean` and `lake`.
  No network. The profile was found by experiment with Lean 4.37.1; each rule is one
  the check fails without. Tried by hand: with eval allowed, `#eval` that writes a
  file in the home folder, reads `~/.zshrc` or starts `/usr/bin/touch` or `/bin/sh`
  gets "operation not permitted", and nothing is written. Where there is no
  `sandbox-exec` (not macOS) the endpoint answers 501 unless fundera was started with
  `--lean-unsandboxed`.
- **The text filter is a seat belt.** Source that holds `#eval`, `run_cmd`,
  `run_elab`, `run_meta`, `initialize`, `builtin_initialize`, `IO.Process`, `IO.FS`,
  `unsafe`, `extern`, `implemented_by` or `#exit` is refused (422) unless the
  request sets `"allow_eval": true` and fundera was started with
  `--lean-allow-eval`. The filter is easy to get around (a macro, another spelling)
  and also refuses harmless text such as these words in a comment. It is never the
  protection on its own.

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

- A stalled client is dropped after `--socket-timeout` seconds of no progress in
  one read or write. A client that sends one byte just inside each timeout can still
  hold a connection; the connection cap bounds how many it can hold.
- At most `--max-connections` connections are served at once; the next is answered
  503 and closed at once.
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
`lean_sandbox.sb`, `app.py` (request handling), `server.py` (standard-library HTTP
server), `__main__.py`. Tests are in `tests/` and use hand-written fakes for the
worker pool and for the programs Lean runs.
