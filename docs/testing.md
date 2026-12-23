# Testing

TLPS tests use five categories:

| Category | Purpose | Inputs and location |
|---|---|---|
| `spec` | Check shared language, diagnostics, limits, and canonical-output behavior. | `tests/fixtures/spec/`; native runners live under each implementation's test tree. |
| `unit` | Check an implementation's local behavior and components. | Implementation-local test files. |
| `integration` | Check interactions across an implementation's public surfaces or complete examples. | Implementation-local integration test directories or equivalent test targets. |
| `seed_regression` | Run deterministic ordinary tests against the checked-in corpus that originated as fuzz seeds. | `tests/fixtures/fuzz/`; native runners live under implementation test trees. |
| `fuzz` | Use an engine to mutate inputs and execute fuzz targets. | Go, C, C++, and Rust targets; see commands below. |

`seed_regression` is not fuzzing: it checks fixed inputs with ordinary test
runners. The shared directory remains named `tests/fixtures/fuzz/` because its
contents are the seed corpus. Engine-driven input mutation belongs only to the
`fuzz` category.

## Shared specification fixtures

The four groups under `tests/fixtures/spec/` are `valid`, `invalid`,
`canonical`, and `limits`. Their companion-file contract and comparison rules
are documented in the [shared fixture contract](../tests/fixtures/README.md).
Native runners consume the shared fixtures directly; the directory does not
contain implementation-specific copies.

Each native runner discovers `.tlps` sources from the category directories and
validates the required companions. Adding a source and its companions makes it
available to the runners without updating a manifest. Missing, orphaned, and
unexpected companions are fixture errors.

Discovery verifies the fixture set and its expected results. It does not prove
that every specification clause has a fixture or that host-language conversion,
C ABI lifecycle, or source-preserving behavior has native coverage. Those
behaviors require implementation-local tests.

## Seed regression and fuzzing

Go provides three native `testing.F` fuzz targets: `FuzzLexer`, `FuzzParser`,
and `FuzzMarshal`. C, C++, and Rust provide libFuzzer targets for lexer,
parser, and marshal, as well as separate deterministic seed-regression runners.
Rust's separate `rust/fuzz/` Cargo package uses `libfuzzer-sys`; the published
library crate remains free of external dependencies.

The root Makefile exposes `make fuzz-go`, `make fuzz-c`, `make fuzz-cpp`,
`make fuzz-rust`, `make fuzz`, and `make fuzz-smoke`. Each target is run for
`FUZZ_SECONDS` seconds by default. `fuzz-smoke` uses
`FUZZ_SMOKE_SECONDS` (10 seconds by default).

C, C++, and Rust fuzzing use Clang/libFuzzer. Rust harnesses can be built on
stable Rust, while coverage-guided instrumentation and sanitizer support may
require a nightly toolchain. CI attempts the Rust fuzz package build and reports
`fuzz smoke skipped` if Clang is unavailable or the package cannot be built.

## Implementation test guides

- [JavaScript and TypeScript package tests](../bindings/javascript/README.md)
- [Go fuzz targets and seed corpus](../go/fuzz/README.md)
- [C implementation tests](../c/README.md)
- [C fuzz targets](../c/fuzz/README.md)
- [C++ implementation tests](../cpp/README.md)
- [C++ fuzz targets](../cpp/fuzz/README.md)
- [Rust implementation tests](../rust/README.md)
- [Rust seed regression](../rust/fuzz/README.md)
- [Rust libFuzzer targets](../rust/fuzz/README.md)

Last reviewed: 2026-12-23
