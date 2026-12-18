# fundera Lean project

The Lake project that fundera's Lean door checks proofs in. Point the door at it:

    FUNDERA_LEAN_PROJECT=/path/to/services/fundera/lean-project

A proof file is checked with `lake env lean <file>` run in this folder.

## Pinned versions

- mathlib: release tag `v4.37.0` (commit `b19a33db3379b26e9dd8e640ee93c4f0548fca0a`), set in `lakefile.toml`.
- Lean: `leanprover/lean4:v4.37.0`, in `lean-toolchain`, the toolchain that mathlib tag requires. elan fetches it on first use.
- Every dependency of mathlib is pinned to an exact commit in `lake-manifest.json`, which is committed.

`.lake/` (mathlib sources and its ready-built cache) is git-ignored.

## Set up on a new machine

    lake exe cache get

`lake exe cache get` downloads mathlib's ready-built files. Never build mathlib from source here: it takes hours.

## Update

1. Pick a mathlib release tag `vX.Y.Z` (`git ls-remote --tags https://github.com/leanprover-community/mathlib4.git`).
2. Set `rev = "vX.Y.Z"` in `lakefile.toml`.
3. Copy that tag's `lean-toolchain` file here.
4. Run `lake update`, then `lake exe cache get`.
5. Check the samples below, and commit `lakefile.toml`, `lean-toolchain` and `lake-manifest.json` together.

## Size on disk

- `.lake/`: 7.6 GB (mathlib 7.2 GB).
- The Lean v4.37.0 toolchain under elan: 3.3 GB.

## Samples and check times

Measured on an Apple silicon Mac, wall time of `lake env lean <file>`:

| File | Result | Time |
| --- | --- | --- |
| `Check/EvenSum.lean` (`import Mathlib`) | passes | 10 to 30 s |
| `Check/EvenSumNarrow.lean` (two narrow imports) | passes | about 4 s |
| `Check/WrongProof.lean` (`import Mathlib`) | fails, exit 1 | 5 to 11 s |

Most of the time is loading the imports, not the proof. A narrow import is several times faster
than `import Mathlib`. The wrong proof fails with a readable message, for example
`Check/WrongProof.lean:7:12: error: unsolved goals` and the goal left open.

## License

mathlib and Lean 4 are under the Apache License 2.0, read in the `LICENSE` file of each project at
tag `v4.37.0`: github.com/leanprover-community/mathlib4 and github.com/leanprover/lean4.
