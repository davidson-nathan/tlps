# Public Example Inventory

This inventory distinguishes runnable programs from snippets and language
examples. Exact stdout checks are required for runnable programs that print
output. TLPS source samples, EBNF fragments, shell commands, diagnostics, and
expected-output blocks illustrate data or command syntax rather than programs.

| Document | Example | Classification | Current output evidence |
|---|---|---|---|
| `../../README.md` | Quick Start: Basic Usage | Complete Go program | Exact stdout assertion in `go/examples_test.go` |
| `../../README.md` | File Parsing | Complete Go program | Exact stdout assertion in `go/examples_test.go` |
| `../../README.md` | Marshaling | Go API snippet | Inline canonical output; fragment lacks package/import/main, not run as a complete program |
| `../../README.md` | Anonymous fields | Complete Go program | Exact stdout assertion in `go/examples_test.go` |
| `../../README.md` | Cycle rejection | Complete Go program | Exact stdout assertion in `go/examples_test.go` |
| `../tlps-language-specification.md` | Complete API example | Complete Go program | Exact stdout assertion in `go/examples_test.go` |
| `../../c/README.md` | `c/examples/basic.c` | Runnable C program | Checked against `tests/fixtures/examples/c/basic.stdout` by CTest `tlps_c_example_output` |
| `../../cpp/README.md` | `cpp/examples/introspection.cpp` | Runnable C++ program | Checked against `tests/fixtures/examples/cpp/introspection.stdout` by CTest `tlps_cpp_example_introspection_output` |
| `../../cpp/README.md` | `cpp/examples/exact_numbers.cpp` | Runnable C++ program | Checked against `tests/fixtures/examples/cpp/exact_numbers.stdout` by CTest `tlps_cpp_example_exact_numbers_output` |
| `../../cpp/README.md` | `cpp/examples/conversion.cpp` | Runnable C++ program | Checked against `tests/fixtures/examples/cpp/conversion.stdout` by CTest `tlps_cpp_example_conversion_output` |
| `../../cpp/README.md` | `cpp/examples/unions.cpp` | Runnable C++ program | Checked against `tests/fixtures/examples/cpp/unions.stdout` by CTest `tlps_cpp_example_unions_output` |
| `../../cpp/README.md` | `cpp/examples/limits.cpp` | Runnable C++ program | Checked against `tests/fixtures/examples/cpp/limits.stdout` by CTest `tlps_cpp_example_limits_output` |
| `../../cpp/README.md` | `cpp/examples/diagnostics.cpp` | Runnable C++ program | Checked against `tests/fixtures/examples/cpp/diagnostics.stdout` by CTest `tlps_cpp_example_diagnostics_output` |
| `../../cpp/README.md` | `cpp/examples/canonical.cpp` | Runnable C++ program | Checked against `tests/fixtures/examples/cpp/canonical.stdout` by CTest `tlps_cpp_example_canonical_output` |
| `../../cpp/README.md` | Native conversion customization | C++ API snippet | Not a standalone program |
| `../../rust/README.md` | Parsing and ownership | Rust doctest snippet | Compiled, no stdout |
| `../../rust/README.md` | `rust/examples/basic.rs` | Runnable Rust program | Checked by `tests/fixtures/examples/rust/basic.stdout` |
| `../../rust/README.md` | `rust/examples/exact_numbers.rs` | Runnable Rust program | Checked by `tests/fixtures/examples/rust/exact_numbers.stdout` |

The runnable C and C++ examples are checked against the expected stdout files
under `tests/fixtures/examples/` by CTest, and the runnable Go examples
(including the specification Complete API example) are checked by exact stdout
assertions in `go/examples_test.go`. Rust example output checks run in the Cargo
test suite. The `Marshaling` snippet and the Rust doctest snippet are not
standalone programs and are therefore not executed as complete examples.

Last reviewed: 2026-12-23
