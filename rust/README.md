# TLPS for Rust

The `tlps` crate is an independent, standard-library-only Rust implementation.
It does not link to or call the C, C++, or Go implementations, and it forbids
unsafe code. The conformance target is the shared TLPS v0.3.0 baseline plus
the v0.4.0 object-union discriminator cases explicitly marked in the shared
fixtures. The normative grammar and semantics are in
[`docs/tlps-language-specification.md`](../docs/tlps-language-specification.md).

## Parsing and document ownership

`Document::parse`, `Document::parse_bytes`, and their options variants parse
UTF-8 source. `Document::parse_reader` reads up to the configured input limit.
The document owns its source and parsed declarations. `Value<'doc>`,
`Schema<'doc>`, and `Number<'doc>` borrow from the document, so those views
cannot outlive it in safe Rust.

```rust
use tlps::Document;

let document = Document::parse("const name = \"demo\";")?;
assert_eq!(document.value("name").and_then(|v| v.as_str()), Some("demo"));
# Ok::<(), tlps::Error>(())
```

The parser retains declaration order, typed constants, struct defaults,
references, aliases, enums, unions, and an optional final default selector.
`Document::declarations`, `Document::schema`, `Document::schemas`,
`Document::value`, and `Document::default_value` provide access. `Schema` exposes
its declaration, fields, required/optional metadata, guarded recursive fields,
alias target, union branches, enum members, and schema kind. `Value`
provides checked kind-specific accessors and ordered entry/element iteration.

The private syntax stage retains raw tokens and trivia, adds declaration,
field, enum-member, type/value, type-argument, and collection-entry nodes, and
inserts zero-width markers for missing grammar tokens and delimiters. The AST
builder dispatches from CST declaration production nodes and lazily traverses
their nested nodes in source order. Semantic validation runs afterward,
before a public `Document` is returned.

## Numbers, encoding, and conversions

`Number<'doc>` retains the exact source lexeme and supports checked signed,
unsigned, and floating conversions, exact integer checks, equality, and
normalized canonical rendering. `OwnedNumber` provides the same operations for
application-created decimal lexemes.

`Document::canonical` and `Document::write_canonical` emit canonical TLPS. The
writer API accepts an output-byte limit and reports I/O errors. `FromTlps`
includes primitive numeric and string conversions, `Option`, `Vec`, ordered
maps, and tuples up to arity four. `StructDecoder` provides required/optional
field lookup and unknown-field rejection for handwritten native struct
conversions. The conversion context shares a checked value-node budget across
nested fields, supports explicit path extensions with `with_path`, and reports
path-aware limit errors. `EnumDecoder` checks
string and signed/unsigned numeric enum member tables; `UnionDecoder` reads the
validated `$type` discriminator, checks branch selection, and exposes branch
fields.

`ToTlps` builds owned `ParsedValue` values for primitives, options, vectors,
arrays, maps, and tuples. `StructEncoder` supports handwritten struct
conversions. `Document::with_value` validates a converted value against the
document's schemas, applies configured value and output budgets, and returns a
new document without mutating the source document.

## Limits and diagnostics

`Limits` configures input, output, token, declaration, depth, collection,
string, number, identifier, key, schema/value-node, union, and reference-work
budgets. `Error` exposes a stable category and code, byte span, optional path,
related locations, phase, and cause. Display text is descriptive; callers
should branch on the structured fields.

## Shared conformance and examples

The Rust specification runner reads the shared `tests/fixtures/spec/` files
directly. It checks valid semantic records, invalid diagnostic fields,
canonical bytes and idempotence, and case-local resource limits. The
`seed_regression` Cargo test target runs every seed in `tests/fixtures/fuzz/`
through the lexer, parser/validator, and canonical-number paths and checks that
repeated runs agree.

Coverage-guided fuzz targets for those paths are maintained in the separate
`rust/fuzz/` package and do not add dependencies to the published `tlps` crate.
Run them with `make fuzz-rust` or see the [Rust fuzz guide](fuzz/README.md).
The targets build on stable Rust; coverage-guided instrumentation and sanitizer
support may require nightly.

Examples are in `rust/examples/`; their exact stdout is recorded in matching
`.stdout` files and checked by `tests/integration/examples.rs`.

```sh
cargo check --manifest-path rust/Cargo.toml --all-targets
cargo test --manifest-path rust/Cargo.toml --all-targets
make build-rust
make test-rust
```

The crate targets Rust 2021 with a declared minimum compiler of 1.75.

Last reviewed: 2026-12-19
