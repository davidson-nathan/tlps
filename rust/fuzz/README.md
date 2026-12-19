# Rust fuzz targets

This standalone Cargo package supplies three libFuzzer binaries: `lexer`,
`parser`, and `marshal`, in `src/`. It uses `libfuzzer-sys` and depends on the
local `tlps` library crate. The parent crate excludes this package, preserving
the published library's dependency graph.

From the repository root, run an individual binary with:

```sh
cargo run --release --manifest-path rust/fuzz/Cargo.toml --bin lexer -- -max_total_time=300 fuzz-work/rust/lexer tests/fixtures/fuzz/lexer
cargo run --release --manifest-path rust/fuzz/Cargo.toml --bin parser -- -max_total_time=300 fuzz-work/rust/parser tests/fixtures/fuzz/parser
cargo run --release --manifest-path rust/fuzz/Cargo.toml --bin marshal -- -max_total_time=300 fuzz-work/rust/marshal tests/fixtures/fuzz/marshal
```

The Makefile wrappers run the three targets using the working corpus first and
the shared seeds second:

```sh
make fuzz-rust
make fuzz-rust FUZZ_SECONDS=10
make fuzz-smoke
```

Clang is selected for libFuzzer's C/C++ runtime by the Makefile recipe.
Coverage-guided instrumentation and sanitizer support may require nightly Rust;
the harness package itself is intended to build with stable Rust.

The deterministic checks remain available through
`cargo test --manifest-path rust/Cargo.toml --test seed_regression`. Both the
fixed-input tests and engine harnesses accept expected parse errors and fail on
nondeterministic outcomes, lost lexer bytes, or non-idempotent canonical output.

Last reviewed: 2026-12-19
