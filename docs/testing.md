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

## Local test and CI commands

Run `make test` for the C, C++, Go, Rust, Python, and JavaScript suites.
The summary points to logs in `build/tests/logs/`. Set `VERBOSE=1` to stream
suite output. The individual `test-*` targets remain available, and
`make test-native` runs the native language suites directly.

Before pushing, run `make test && make ci`. The CI target runs the
host-compatible build, vet, and fuzz smoke checks without repeating `make test`.
It also builds a host SDK archive, compiles consumers against the extracted SDK,
and packs and tests the JavaScript package from an isolated offline consumer.
Artifacts and logs are retained under `build/ci/`. Optional analysis and native
fuzzing depend on available tools. Rust fuzzing uses the local Cargo cache in
offline mode. Other platform artifacts and publication remain CI workflow tasks.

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
- [Visual Studio Code extension tests](../editors/vscode/DEVELOPMENT.md)
- [Go fuzz targets and seed corpus](../go/fuzz/README.md)
- [C implementation tests](../c/README.md)
- [C fuzz targets](../c/fuzz/README.md)
- [C++ implementation tests](../cpp/README.md)
- [C++ fuzz targets](../cpp/fuzz/README.md)
- [Rust implementation tests](../rust/README.md)
- [Rust seed regression](../rust/fuzz/README.md)
- [Rust libFuzzer targets](../rust/fuzz/README.md)

The VS Code extension has two test targets. `make test-vscode` compiles the
extension and runs grammar, icon, and packaged-runtime dependency tests.
`make test-vscode-host` compiles and runs tests in the Visual Studio Code
extension host. After compilation, the documentation contract test can be run
directly with `node --test editors/vscode/out/test/docs.test.js`.

Last reviewed: 2026-12-23
