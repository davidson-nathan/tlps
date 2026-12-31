# Go API guide

Install the Go module with `go get github.com/davidson-nathan/tlps/go`.
To update an existing dependency, run
`go get github.com/davidson-nathan/tlps/go@latest`.
The [language specification](tlps-language-specification.md) defines TLPS syntax
and semantics. Start with the [README](../README.md) for a basic example.

## File parsing

```go
package main

import (
    "fmt"
    "os"
    "path/filepath"

    "github.com/davidson-nathan/tlps/go"
)

func main() {
    dir, err := os.MkdirTemp("", "tlps-example-")
    if err != nil {
        panic(err)
    }
    defer os.RemoveAll(dir)
    path := filepath.Join(dir, "project.tlps")
    if err := os.WriteFile(path, []byte(`const name = "demo";`), 0600); err != nil {
        panic(err)
    }
    doc, err := tlps.ParseFileWithLimits(path, tlps.DefaultLimits())
    if err != nil {
        panic(err)
    }
    var config struct {
        Name string `tlps:"name"`
    }
    if err := doc.Decode(&config); err != nil {
        panic(err)
    }
    fmt.Println(config.Name)
}
// Output:
// demo
```

`ParseFile` uses `DefaultLimits`. Use `ParseFileWithLimits` for untrusted files
or applications that need a smaller input, depth, declaration, collection,
string, or conversion budget.

## Marshaling

```go
config := struct {
    Host string `tlps:"host"`
    Port int    `tlps:"port"`
}{
    Host: "localhost",
    Port: 8080,
}

data, err := tlps.Marshal(&config)
if err != nil {
    panic(err)
}

fmt.Println(string(data))
// Output:
// const host = "localhost";
// const port = 8080;
```

`Marshal` encodes a struct or string-keyed map as a document with one
top-level constant per field or key. It never adds a `default` declaration.
Use `MarshalDefault` to encode a value under one name and explicitly select
it as the default. Read that value with `UnmarshalDefault`.

```go
package main

import (
    "fmt"

    "github.com/davidson-nathan/tlps/go"
)

type Config struct {
    Dependencies map[string]string `tlps:"dependencies"`
    Allow        []string          `tlps:"allow"`
}

func main() {
    config := Config{
        Dependencies: map[string]string{},
        Allow:        []string{},
    }
    data, err := tlps.MarshalDefault("config", config)
    if err != nil {
        panic(err)
    }

    var decoded Config
    if err := tlps.UnmarshalDefault(data, &decoded); err != nil {
        panic(err)
    }
    fmt.Println(decoded.Dependencies != nil, decoded.Allow != nil)
}
// Output:
// true true
```

Empty maps and slices retain their type information in the generated source.
For example, a named empty string slice can be written as
`const allow: array<string> = [];`. Nested empty collections use typed
helper constants referenced by the containing value. The encoder uses `any`
for element types without a portable mapping, including `[]any` and
`map[string]any`. Nil maps and slices encode as `null` and decode to nil;
non-nil empty collections decode to non-nil empty collections.

Helper constants are visible in the document root. Use `UnmarshalDefault` or
`UnmarshalNamed` to decode the selected value without including helpers.
`Unmarshal` decodes every root constant.

For multiple named values, use the builder and select the default explicitly.
Check the errors returned by each operation.

```go
builder := tlps.NewBuilder()
if err := builder.Const("development", devConfig); err != nil {
    panic(err)
}
if err := builder.Const("production", prodConfig); err != nil {
    panic(err)
}
if err := builder.Default("production"); err != nil {
    panic(err)
}
doc, err := builder.Build()
if err != nil {
    panic(err)
}
data, err := doc.Marshal()
if err != nil {
    panic(err)
}
```

The builder accepts at most one default, which must name an existing constant.
The emitted default declaration comes after all declarations.

Anonymous Go fields are structural fields in TLPS, not promoted fields. An
anonymous `Base` field is encoded as `base` by lowerCamelCase, or by its
explicit `tlps` tag, and its contents remain nested:

```go
package main

import (
    "fmt"

    "github.com/davidson-nathan/tlps/go"
)

type Base struct {
    Host string `tlps:"host"`
}

type Config struct {
    Base
    Port int `tlps:"port"`
}

func main() {
    var config struct {
        Config Config `tlps:"config"`
    }
    if err := tlps.Unmarshal([]byte(`const config = { base: { host: "localhost" }, port: 8080 };`), &config); err != nil {
        panic(err)
    }
    fmt.Printf("%s %d\n", config.Config.Host, config.Config.Port)
}
// Output:
// localhost 8080
```

The corresponding marshaled object is
`config: { base: { host: "localhost" }, port: 8080 }`. Flattened input with
`host` beside `port` is rejected as an unknown field.

Marshal rejects active reference cycles instead of recursing indefinitely.
Shared pointers, maps, or slices are allowed when they are reused by separate
acyclic branches:

```go
package main

import (
    "fmt"

    "github.com/davidson-nathan/tlps/go"
)

type Node struct {
    Next *Node `tlps:"next"`
}

func main() {
    node := &Node{}
    node.Next = node
    _, err := tlps.Marshal(struct {
        Node *Node `tlps:"node"`
    }{Node: node})
    fmt.Println(err)
}
// Output:
// tlps: cannot marshal cyclic value
```

---

## Struct tags

Use the `tlps` struct tag to map fields to schema names:

```go
var config struct {
    Host     string `tlps:"host"`        // Maps to "host" const
    Port     int    `tlps:"port"`        // Maps to "port" const
    UserName string `tlps:"username"`    // Maps to "username" const
}
```

**Field name mapping priority:**
1. `tlps` tag → exact match
2. Untagged Go field names → lowerCamelCase (e.g., `HostName` → "hostName")
3. Exact Go field name, retained for compatibility

Initialisms are treated as one word, so `URL` becomes `url` and `HTTPServer`
becomes `httpServer`. When marshaling, the resulting top-level name must be a
valid TLPS identifier. Explicit tags that are invalid top-level names are
rejected, while invalid nested object keys are quoted.

---

## API reference

### `Unmarshal(data []byte, v any) error`
Parses TLPS data and decodes the complete implicit root into `v`.

### `Parse(data []byte) (*Document, error)`
Parses a document whose root contains every top-level `const` in source order.

### `ParseFile(path string) (*Document, error)`
Reads and parses a `.tlps` file.

### `ParseFileWithLimits(path string, limits Limits) (*Document, error)`
Reads and parses a file with bounded input reading before allocation. File and
limit errors use the `tlps:` error prefix.

### `Document` decoding
`Names` and `Has` inspect root children. `DecodeNamed` selects one child by
exact name. `DecodeDefault` selects the child named by a final `default name;`
declaration. The selector never changes the root.

Every top-level `const` remains in the implicit root. References are
backward-only and are shared internally while parsing. Generic map and
interface decoding receives defensive deep copies. Each decode uses one
traversal budget for typed and generic values, enforcing `MaxValueNodes` and
`MaxDepth`. `Decode` aggregates the budget across all root constants, while
`DecodeNamed` and `DecodeDefault` each start a fresh budget. Typed decoding
retains source positions for type and unknown-field diagnostics.

`Decode` is strict for structs: every top-level const must match a destination
field, otherwise it returns `ErrUnknownField`. Use `DecodeNamed` when a
document contains multiple named values but only one belongs to a destination.

`UnmarshalNamed` and `UnmarshalDefault` are byte-slice convenience forms.

### `Number`
Generic map and interface decoding preserves number spelling as `Number`.
Use `Int64`, `Uint64`, or `Float64` for explicit conversion.

### `Marshal(v any) ([]byte, error)`
Returns the tlps encoding of `v`.

Top-level names must be valid TLPS identifiers. Nested object keys that are not
identifiers are quoted. `Number` values are validated before emission, maps
must have string keys, non-finite floating-point values are rejected, and
active reference cycles are rejected with `tlps: cannot marshal cyclic value`.
Anonymous Go fields are emitted as named nested fields, never flattened.

### `MarshalDefault(name string, v any) ([]byte, error)`
Encodes `v` as the named constant `name` and appends `default name;`.
The name must be a valid, non-reserved constant identifier. The result can be
read with `UnmarshalDefault` or `UnmarshalNamed`. Encoding errors, cycle
detection, and resource limits apply as with `Marshal`.

### `NewDecoder(r io.Reader) *Decoder`
Creates a decoder that reads from an input stream.

### `NewEncoder(w io.Writer) *Encoder`
Creates an encoder that writes to an output stream.

---

## Decoding behavior

The public Go API parses TLPS and maps values to Go destinations. `Unmarshal`
decodes the complete implicit root. `UnmarshalNamed` decodes one named
constant. `UnmarshalDefault` decodes the constant selected by `default`.
The equivalent parsed-document methods are `Decode`, `DecodeNamed`, and
`DecodeDefault`. Destinations must be non-nil pointers. Root decoding accepts
structs or maps with string keys.

Struct fields use an explicit `tlps` tag when present. Without a tag, the
generated name is the lowerCamelCase form of the exported Go field name.
Anonymous Go fields are structural nested fields, not promoted fields. An
anonymous field is therefore encoded and decoded under its generated name or
explicit tag.

When decoding to `map[string]any` or an empty interface, strings, booleans,
arrays, objects, and null retain their natural Go forms, while numbers are
`tlps.Number` values. An interface with methods, a non-string map key type, an
unexported destination field, or an unmatched struct field is rejected.
Null assigns to pointers, maps, slices, and interfaces. Assigning null to a
non-nullable destination, such as a string or integer, is rejected.
Missing fields in an ordinary Go destination retain the destination's zero
value. Struct-schema required-field checking applies to TLPS struct
instantiation, not to an unrelated Go destination struct.

`Parse`, `ParseWithLimits`, `ParseFile`, and `ParseFileWithLimits` return a
retained `Document`. A document exposes its source, names, root, named values,
default name, ordered declarations, schema, and typed immutable value views.
`NewDecoder` and `NewEncoder` provide stream-oriented equivalents. A builder
can add named constants and one default selector before building a document.

## Go-value encoding

`Marshal` emits one top-level `const` per exported field of a Go struct, in
field order. For a Go map, top-level string keys are sorted lexically. Nested
map keys are also sorted lexically. A top-level name must be a valid
non-reserved identifier. Nested keys that are not valid bare identifiers are
quoted.

Strings use the implementation's quoted UTF-8 form. Signed and unsigned
integers use exact decimal notation. Finite floats use the shortest decimal
form selected for their width and do not use non-finite values. `Number`
values are emitted using their validated original lexemes. Slices and arrays
are inline. Nested structs and maps are multiline with four-space indentation.
Nil pointers, interfaces, maps, and slices encode as `null` when used as
values. Non-nil empty collections encode with explicit TLPS types. Nested
helper constants are generated deterministically and avoid collisions with
user-provided constant names. Reserved keyword and invalid identifier keys
are quoted. A nil top-level map passed to `Marshal`, a cyclic pointer/map/slice
graph, a non-string map key, a duplicate generated key, an invalid `Number`,
a non-finite float, or an unsupported Go kind is rejected. Shared acyclic
values may be reused in separate branches.

`Marshal` encodes values, not retained schema declarations. Use
`Document.Marshal` when type, struct, enum, union, default, or reference
declarations must be retained.

## Go resource limits

`DefaultLimits` supplies these finite limits. `ParseWithLimits`, file parsing,
stream decoding, document decoding, and encoding normalize every non-positive
configured field back to its default. The two alias fields are normalized into
their canonical fields. When both spellings are supplied through the Go API,
the canonical field remains authoritative.

The table lists the Go `Limits` fields and defaults. A value at the limit is
accepted. The next unit produces a limit diagnostic.

| Limit field | Default | What it counts |
|---|---:|---|
| `MaxInputBytes` | 10 MiB | Complete source bytes |
| `MaxOutputBytes` | 10 MiB | Emitted output bytes |
| `MaxTokens` | 2,000,000 | Lossless emitted tokens, including trivia, illegal tokens, and EOF |
| `MaxDepth` | 128 | Active semantic value depth |
| `MaxTypeDepth` | 128 | Active type-expression depth |
| `MaxTypeNodes` | 100,000 | Type-expression primary nodes |
| `MaxDeclarations` | 10,000 | Top-level const, struct, type, enum, and default declarations |
| `MaxIdentifierBytes` | 1 MiB | One decoded identifier in UTF-8 bytes |
| `MaxStructFields` | 1,024 | Fields in one struct definition or encoded struct object |
| `MaxMapEntries` | 100,000 | Logical entries in one object or map |
| `MaxArrayEntries` | 100,000 | Elements in one array or slice |
| `MaxStringBytes` | 1 MiB | One decoded string or key in UTF-8 bytes |
| `MaxKeyBytes` | 10 MiB | Total decoded key bytes in one object/map operation |
| `MaxValueNodes` | 1,000,000 | Semantic value records, including expanded reference/default copies and operation traversal records |
| `MaxEnumMembers` | 10,000 | Members in one enum |
| `MaxUnionBranches` | 1,024 | Branches in one union and candidate attempts selected for that union |
| `MaxTotalStructFields` | 100,000 | Struct fields across one operation |
| `MaxTotalEnumMembers` | 100,000 | Enum members across one operation |
| `MaxTotalUnionBranches` | 100,000 | Union branches across one operation |
| `MaxTotalArrayEntries` | 1,000,000 | Array elements across one operation, including expanded values |
| `MaxTotalMapEntries` | 1,000,000 | Map/object entries across one operation, including expanded values |
| `MaxConstReferenceWork` | 1,000,000 | One backward-reference edge and its expanded value copy |
| `MaxReferenceWork` | 1,000,000 | Alias of `MaxConstReferenceWork` |
| `MaxValidationWork` | 10,000,000 | One semantic type/value validation visit |
| `MaxUnionWork` | 10,000,000 | One union branch attempt, including rejected candidates |
| `MaxDiagnostics` | 128 | One retained diagnostic record; one deterministic truncation record may follow the retained cap |
| `MaxDiagnosticRecords` | 128 | Alias of `MaxDiagnostics` |
| `MaxRelatedSpans` | 256 | One retained related span on a diagnostic |
| `MaxConversionNodes` | 1,000,000 | One typed or generic conversion node |
| `MaxNumberDigits` | 1,000,000 | ASCII digits in one numeric lexeme or later number operation |
| `MaxNumberExponent` | 1,000,000 | Absolute exponent magnitude used by a bounded number operation |

The parser's lexeme digit check is distinct from later `Number` operations.
`Number.RationalWithLimits`, `EqualWithLimits`, `IsIntegralWithLimits`,
`CanonicalWithLimits`, `Int64WithLimits`, `Uint64WithLimits`,
`Float32WithLimits`, and `Float64WithLimits` accept caller-supplied limits.
The no-argument methods retain their existing API behavior. Canonical rendering
does not expand a large exponent and the existing `Canonical` method does not
silently acquire a new ceiling.

Each parse, decode, or encode call uses one deterministic budget shared by its
suboperations. References, struct defaults, rejected union branches, and
immutable value sharing cannot reset the value, validation, collection,
conversion, diagnostic, or output counters.

Limit failures use the structured diagnostic codes and phases assigned by the
diagnostic contract. Input, token, and output failures use `CodeInputLimit`,
`CodeTokenLimit`, and `CodeOutputLimit`. Other resource failures use the
existing `CodeLimit`, `CodeValidationLimit`, `CodeUnionLimit`,
`CodeReferenceLimit`, or `CodeDiagnosticTruncated` families. Exact error prose
is not the machine-readable contract.


## Complete document example

The following program is a complete Go program. It parses schema and data
declarations, prints the root names and selected default, and prints canonical
document encoding.

```go
package main

import (
	"fmt"

	"github.com/davidson-nathan/tlps/go"
)

func main() {
	doc, err := tlps.Parse([]byte(`
type Port = uint16;
struct Server { host: string = "localhost"; port: Port = 80 }
const server = Server!{host = "edge", extra = true};
default server;
`))
	if err != nil {
		panic(err)
	}

	fmt.Println(doc.Names())
	name, _ := doc.DefaultName()
	fmt.Println(name)
	encoded, err := doc.Marshal()
	if err != nil {
		panic(err)
	}
	fmt.Print(string(encoded))
}
```

Exact stdout:

```text
[server]
server
type Port = uint16;
struct Server {
    host: string = "localhost";
    port: Port = 80;
};
const server = Server!{host = "edge", port = 80, extra = true};
default server;
```
