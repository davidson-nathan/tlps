# TLPS for Rust

The `tlps` crate is an independent, standard-library-only Rust implementation.
It does not link to or call the C, C++, or Go implementations, and it forbids
unsafe code. The conformance target is the shared TLPS specification and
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

Use `with_native_value` to infer a portable type for native collections,
including empty vectors and maps. Use `with_default_value` to add the value
and select it explicitly, or `with_default` to select an existing constant.
The selector must be unique and is emitted last.

```rust
use tlps::{Document, Limits};

let config = vec![Vec::<String>::new(), vec!["hello".to_owned()]];
let doc = Document::parse("")?
    .with_default_value("config", &config, Limits::default())?;
let source = doc.canonical()?;
# Ok::<(), tlps::Error>(())
```

Custom `ToTlps` implementations can provide `type_expr` to describe their
portable type. Unknown collection element types use `any`.

## Limits and diagnostics

`Limits` configures input, output, token, declaration, depth, collection,
string, number, identifier, key, schema/value-node, union, and reference-work
budgets. `Error` exposes a stable category and code, byte span, optional path,
related locations, phase, and cause. Display text is descriptive; callers
should branch on the structured fields.

## Examples and build

See `rust/examples/` for complete programs.

The crate targets Rust 2021 with a declared minimum compiler of 1.75.
