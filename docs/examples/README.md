# Public Example Inventory

This inventory distinguishes runnable programs from snippets and language
examples. Exact stdout checks are required for runnable programs that print
output. TLPS source samples, EBNF fragments, shell commands, diagnostics, and
expected-output blocks illustrate data or command syntax rather than programs.

| Document | Example | Classification | Current output evidence |
|---|---|---|---|
| `../../README.md` | Quick Start: Basic Usage | Complete Go program | Inline output comments; no dedicated executable check |
| `../../README.md` | File Parsing | Complete Go program | Inline `demo` output; no dedicated executable check |
| `../../README.md` | Marshaling | Go API snippet | Inline canonical output; fragment lacks package/import/main |
| `../../README.md` | Anonymous fields | Complete Go program | Inline output; no dedicated executable check |
| `../../README.md` | Cycle rejection | Complete Go program | Inline error output; no dedicated executable check |
| `../tlps-language-specification.md` | Complete API example | Complete Go program | Exact stdout is shown; not checked by an executable example test |
| `../../c/README.md` | `c/examples/basic.c` | Runnable C program | No checked stdout file |
| `../../cpp/README.md` | `cpp/examples/introspection.cpp` | Runnable C++ program | No checked stdout file |
| `../../cpp/README.md` | `cpp/examples/exact_numbers.cpp` | Runnable C++ program | No checked stdout file |
| `../../cpp/README.md` | `cpp/examples/conversion.cpp` | Runnable C++ program | No checked stdout file |
| `../../cpp/README.md` | `cpp/examples/unions.cpp` | Runnable C++ program | No checked stdout file |
| `../../cpp/README.md` | `cpp/examples/limits.cpp` | Runnable C++ program | No checked stdout file |
| `../../cpp/README.md` | `cpp/examples/diagnostics.cpp` | Runnable C++ program | No checked stdout file |
| `../../cpp/README.md` | `cpp/examples/canonical.cpp` | Runnable C++ program | No checked stdout file |
| `../../cpp/README.md` | Native conversion customization | C++ API snippet | Not a standalone program |
| `../../rust/README.md` | Parsing and ownership | Rust doctest snippet | Compiled, no stdout |
| `../../rust/README.md` | `rust/examples/basic.rs` | Runnable Rust program | Checked by `rust/examples/basic.stdout` |
| `../../rust/README.md` | `rust/examples/exact_numbers.rs` | Runnable Rust program | Checked by `rust/examples/exact_numbers.stdout` |

The runnable C, C++, and Go examples still need executable exact-output checks
or an explicit documented reason that their output is not part of the public
contract. Rust example output checks already run in the Cargo test suite.

Last reviewed: 2026-12-13
