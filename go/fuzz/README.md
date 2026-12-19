# Go Fuzz Harness and Targets

This package holds the Go harness and the three engine-driven fuzz targets. The
same harness functions back the deterministic seed regression run under
`go test` and the mutation run under the Go fuzzing engine.

## Layout

| File | Role |
|---|---|
| `corpus.go` | Seed-directory constants and the shared corpus reader. |
| `harness_test.go` | Harness checks (`checkLexer`, `checkParser`, `checkMarshal`), input scanning, diagnostic fingerprints, and reduced smoke limits. |
| `lexer_fuzz_test.go` | `FuzzLexer` target. |
| `parser_fuzz_test.go` | `FuzzParser` target. |
| `marshal_fuzz_test.go` | `FuzzMarshal` target. |

## Seed corpus

Each target reads its seeds from the shared corpus through `readCorpus` and
registers them with `f.Add`:

| Target | Seeds |
|---|---|
| `FuzzLexer` | `tests/fixtures/fuzz/lexer` |
| `FuzzParser` | `tests/fixtures/fuzz/parser` |
| `FuzzMarshal` | `tests/fixtures/fuzz/marshal` |

The seed directory is read-only for the harness. The Go engine keeps generated
inputs in its own cache, so the shared corpus is never modified by a run.

## Checks

- `checkLexer` scans an input twice, requires identical tokens, and requires
  that a successfully lexed UTF-8 source reconstructs byte for byte.
- `checkParser` parses an input twice and requires agreement on success, error
  fingerprint, encoding, and conversion results. Successful parses must also
  reparse byte-identically and be idempotent when encoded again.
- `checkMarshal` encodes a raw number lexeme twice, requires byte-identical
  output, and requires that the output reparses, preserves the typed document,
  and re-encodes idempotently.

Inputs above the smoke limits are skipped rather than rejected.

## Commands

```sh
# Deterministic seed regression phase only (no engine mutation).
go test ./fuzz

# Run one target with engine-generated input for a bounded time.
go test -fuzz=FuzzLexer -fuzztime=30s ./fuzz
go test -fuzz=FuzzParser -fuzztime=30s ./fuzz
go test -fuzz=FuzzMarshal -fuzztime=30s ./fuzz
```

Last reviewed: 2026-12-19
