# TLPS command-line interface

The `tlps` command queries and formats TLPS documents. It targets TLPS
specification v0.3.0. Run `tlps --version` to display the build and compatibility information.

Build the command from the repository root:

```sh
make build-cli
tmp/bin/tlps --version
```

Add `tmp/bin` to your PATH to run the examples below as written.

The [TLPS Language Specification](tlps-language-specification.md) defines the
document grammar and semantics. The query language is described below.

## Invocation and views

```text
tlps [OPTIONS] [QUERY] [PATH]
```

`QUERY` defaults to `.` and `PATH` defaults to stdin. Use `-` as `PATH` to
select stdin explicitly. A file path reads that TLPS document. `-f, --from-file
FILE` reads the query source from a file, not TLPS input.

`tlps fmt [PATH]` formats a complete TLPS document without evaluating a query.
When `PATH` is omitted, it reads stdin. Otherwise, it reads the named file.
The canonical document is written to stdout, and the input file is not modified.

The normal input is the complete implicit root containing every top-level
constant. `--name NAME` selects one named constant. `--default` selects the
constant named by the document's final `default NAME;` declaration.
`--schema` exposes schema declarations for queries. `--document` emits the
complete canonical input document without evaluating a query. These selection
options cannot be combined with each other, and `--null-input` cannot be
combined with document selections. `--document` requires `--output tlps`.

`--null-input` evaluates against null without reading TLPS input. `--output
json` is the default output. `--output tlps` encodes a single result as a
`const result = ...;` document. TLPS result encoding fails when a selected
result has type identity or reference metadata that the result encoder cannot
preserve, including a typed struct result. The diagnostic identifies the
result path, for example:

```text
tlps: output: cannot preserve TLPS identity at /record: selected TLPS API cannot provide declaration dependency closure
```

Use `--document` to retain the complete document and its declarations.

## Output and exit status

JSON output is pretty by default. `-c, --compact` emits compact JSON,
`-S, --sort-keys` sorts object keys, and `-r, --raw` emits string results
without JSON quotes. Raw mode accepts string results only. Formatting flags
apply only to JSON output.

Expressions produce ordered result streams. JSON writes each result on its own
line. TLPS output requires exactly one result. `-e, --exit-status` returns
status 1 when the final result is false, null, or absent. Output may already
have been written.

| Status | Meaning |
|---:|---|
| 0 | Successful command, including help and version output |
| 1 | Input, query, evaluation, output, or requested false-result failure |
| 2 | Invalid arguments or incompatible options |

Diagnostics are written to stderr and result data to stdout. File and
permission errors remain input errors, distinct from query parse and evaluation
errors. Diagnostics do not include the complete source or query as a separate
payload.

## Resource limits

Input and query-file reads are bounded. Output and query evaluation have finite
limits. Override supported positive limits with repeatable
`--limit NAME=VALUE` arguments. A limit may be specified only once. Supported
names are `input-bytes`, `output-bytes`, `tokens`, `depth`, `type-depth`,
`type-nodes`, `declarations`, `identifier-bytes`, `struct-fields`,
`map-entries`, `array-entries`, `string-bytes`, `value-nodes`,
`enum-members`, `union-branches`, `conversion-nodes`, and `number-digits`.

The command does not evaluate code, access the network, execute subprocesses,
load plugins, follow imports, or write input documents. The CLI query runtime
has finite source, AST, nesting, traversal, result, string-growth, and output
budgets. See the [Go resource limits](go-api.md#go-resource-limits) for the
underlying input limits.
Query numeric operations cap one number lexeme at 10,000 bytes and the absolute
exponent at 10,000, independently of the Go API's larger numeric limits.

## Examples

These examples use stdin and show exact stdout:

```sh
printf '%s\n' 'const server = { port: 8080 };' | tlps '.server.port'
```

```text
8080
```

```sh
printf '%s\n' 'const features = ["auth", "logs"];' | tlps '.features[]'
```

```text
"auth"
"logs"
```

`tlps fmt` uses the same canonical document output as `--document --output
tlps`, without the query options:

```sh
printf '%s\n' 'const value=1;' | tlps fmt
```

```text
const value = 1;
```

## CLI query language

The CLI supports a limited query language over TLPS values. Unsupported syntax is rejected.

```ebnf
program = comma-expression ;
comma-expression = pipe-expression, { ",", pipe-expression } ;
pipe-expression = comparison-expression, { "|", comparison-expression } ;
comparison-expression = additive-expression,
                        [ ("==" | "!=" | "<" | "<=" | ">" | ">="), additive-expression ] ;
additive-expression = primary, { "+", primary } ;
primary = path | literal | call | zero-arity-builtin | array-constructor
        | object-constructor | "(", program, ")" ;
path = ".", { identifier | "[" integer "]" | "[" string "]" | "[]" } ;
call = identifier, "(", [ argument-list ], ")" ;
argument-list = pipe-expression, { ",", pipe-expression } ;
array-constructor = "[", [ pipe-expression, { ",", pipe-expression } ], "]" ;
object-constructor = "{", [ object-member, { ",", object-member } ], "}" ;
object-member = identifier, [ ":", pipe-expression ] | string, ":", pipe-expression ;
literal = null | boolean | string | number ;
```

Identifiers use ASCII letters, digits, and underscores, beginning with a
letter or underscore. A comma expression in a constructor or argument must be
parenthesized. Object shorthand `{name}` reads `.name`. Missing object keys and
out-of-range indexes produce null. Applying a path step to an incompatible
value is an error. Only false and null are false in a conditional filter.

The supported builtins are `select(condition)`, `map(expression)`, `has(key)`,
`sort_by(expression)`, and the zero-argument `keys`, `length`, `type`,
`tostring`, `tonumber`, `sort`, `unique`, `add`, `reverse`, and `empty`.
Expressions produce ordered streams. Pipes apply the right side independently
to each left result, commas concatenate streams, and an empty stream is valid.
Numbers are compared and added exactly using decimal arithmetic. Sorting uses
the kind order null, boolean, number, string, array, object, then value order
within a kind. JSON output preserves document order unless `--sort-keys` is
set. The `tostring` builtin uses canonical JSON with object keys ordered by
UTF-8 byte order.

Query evaluation shares its limits across source size, syntax tree size,
nesting, path traversal, result count, string growth, and output. Errors include
one-based source line and column.
