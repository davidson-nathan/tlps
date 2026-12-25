# TLPS Language Specification

## Status and scope

This document specifies the TLPS language implemented by this repository. It
defines source encoding, lexical tokens, grammar, declaration order, values,
types, validation, diagnostics, canonical encoding, and resource limits. TLPS
is a data format. It does not contain executable expressions, functions,
imports, or a runtime.

The public baseline is TLPS v0.3.0. The object-union discriminator rules
described here are targeted for v0.4.0. Existing v0.3.0 documents remain valid.
A v0.3.0 implementation may reject discriminator metadata.

The grammar and semantic rules in this document are normative.

## Notation

The grammar uses EBNF:

- quoted text is a terminal;
- `|` separates alternatives;
- `[ ... ]` is optional;
- `{ ... }` repeats zero or more times;
- parentheses group alternatives or sequences;
- names written in lower case are nonterminals.

Whitespace and comments described in the lexical section may occur between
tokens unless a rule says that a token must be adjacent to another token.

## Lexical specification

### Source encoding and trivia

Source is valid UTF-8. A UTF-8 byte order mark at the beginning of the source
is rejected. A literal NUL character is rejected. Invalid UTF-8 is diagnosed
at the first invalid byte.

The lexer ignores spaces, horizontal tabs, carriage returns, and line feeds.
It recognizes the following comments:

| Form | Extent |
|---|---|
| `//` | From the two slash characters through, but not including, the next line feed or end of source. |
| `/*` ... `*/` | A non-nested block comment. |

An unterminated block comment is an error. A slash that does not begin one of
these comment forms is an illegal character.

### Identifiers and reserved words

Identifiers use the portable ASCII grammar:

```ebnf
identifier = identifier-start, { identifier-continue } ;
identifier-start = "A" ... "Z" | "a" ... "z" | "_" ;
identifier-continue = identifier-start | "0" ... "9" ;
```

Non-ASCII identifier characters are rejected. The following words are reserved
and are emitted as keyword or literal tokens rather than identifiers:

| Word | Token or meaning |
|---|---|
| `const` | Constant declaration |
| `struct` | Struct declaration |
| `type` | Type declaration |
| `enum` | Enum declaration |
| `default` | Final default selector |
| `true`, `false` | Boolean literals |
| `null` | Null literal and type name |

The builtin type names `any`, `bool`, `string`, `number`, `int8`, `int16`,
`int32`, `int64`, `uint8`, `uint16`, `uint32`, `uint64`, `float32`, and
`float64`, together with the constructors `array`, `map`, `tuple`, and
`optional`, cannot be used as top-level constant, struct, type, or enum names.
Other declaration names must still satisfy `identifier` and share one
document namespace.

### Punctuation and literals

The punctuation tokens are `=`, `:`, `!`, `|`, `<`, `>`, `,`, `;`, `{`, `}`,
`[`, and `]`.

String literals are UTF-8 strings delimited by double quotes:

```ebnf
string-literal = '"', { string-character | escape }, '"' ;
string-character = any valid UTF-8 scalar except '"', "\\", and U+0000 through U+001F ;
escape = "\\", ( '"' | "\\" | "/" | "b" | "f" | "n" | "r" | "t"
                  | "x", hex-digit, hex-digit
                  | "u", hex-digit, hex-digit, hex-digit, hex-digit
                  | "U", hex-digit, hex-digit, hex-digit, hex-digit,
                    hex-digit, hex-digit, hex-digit, hex-digit ) ;
hex-digit = "0" ... "9" | "A" ... "F" | "a" ... "f" ;
```

The simple escapes decode to their usual quote, backslash, slash, backspace,
form feed, line feed, carriage return, and tab characters. Numeric escapes
must denote a Unicode scalar value. Surrogates and values greater than
U+10FFFF are rejected. Unknown, truncated, or malformed escapes are rejected.

Object keys may use either an identifier token or a string literal. A keyword
such as `default` must be quoted when used as an object key. String keys may
contain characters that are not valid in identifiers.

Numbers have exact decimal lexemes:

```ebnf
number-literal = [ "-" ], digits,
                 [ ".", digits ],
                 [ ( "e" | "E" ), [ "+" | "-" ], digits ] ;
digits = digit, { digit | "_", digit } ;
digit = "0" ... "9" ;
```

An underscore is permitted only between two digits in one digit sequence. A
leading plus sign, hexadecimal notation, a leading decimal point, a trailing
decimal point, and an exponent without digits are invalid.

## Grammar

The grammar below operates on the tokens produced by the lexer.

```ebnf
document = { declaration } ;

declaration = const-declaration
            | struct-declaration
            | type-declaration
            | enum-declaration
            | default-declaration ;

const-declaration = "const", identifier, [ ":", type-expression ], "=", value, [ ";" ] ;

struct-declaration = "struct", identifier, "{", [ struct-fields ], "}", [ ";" ] ;
struct-fields = struct-field, { [ ";" ], struct-field }, [ ";" ] ;
struct-field = identifier, ":", type-expression, [ "=", value ]
             | identifier, "=", value ;

type-declaration = "type", identifier, "=", type-expression, [ ";" ] ;

enum-declaration = "enum", identifier, ":", enum-underlying, "{",
                   [ enum-members ], "}", [ ";" ] ;
enum-members = enum-member, { [ ";" ], enum-member }, [ ";" ] ;
enum-member = identifier, "=", ( string-literal | number-literal ) ;
enum-underlying = "string" | integer-type ;
integer-type = "int8" | "int16" | "int32" | "int64"
             | "uint8" | "uint16" | "uint32" | "uint64" ;

default-declaration = "default", identifier, [ ";" ] ;

type-expression = type-primary, { "|", type-primary } ;
type-primary = type-name
             | "array", "<", type-expression, ">"
             | "map", "<", type-expression, ">"
             | "tuple", "<", type-expression, { ",", type-expression }, [ "," ], ">"
             | "optional", "<", type-expression, ">" ;
type-name = identifier | "null" ;

value = "null"
      | "true"
      | "false"
      | string-literal
      | number-literal
      | array-value
      | object-value
      | struct-value
      | identifier ;

array-value = "[", [ value, { ",", value }, [ "," ] ], "]" ;
object-value = "{", [ object-entry, { ",", object-entry }, [ "," ] ], "}" ;
object-entry = ( identifier | string-literal ), ":", value ;
struct-value = identifier, [ "!" ], "{",
               [ struct-entry, { ",", struct-entry }, [ "," ] ], "}" ;
struct-entry = ( identifier | string-literal ), "=", value ;
```

The grammar permits omitted semicolons between adjacent struct fields and
between adjacent enum members when token boundaries make the next identifier
unambiguous. A comma is not a field or enum-member separator. Commas are
required between array, object, and struct-instantiation entries, and a
single trailing comma is permitted in each of those forms.

The quoted string key `"$type"` is syntactically an ordinary object key. Its
discriminator meaning is assigned by the semantic rules below only when the
object is validated against a discriminator-required union; the grammar does
not reserve the spelling.

Type constructors accept exactly one argument for `array`, `map`, and
`optional`. `tuple` accepts one or more arguments and permits a trailing comma
inside its angle brackets. Parenthesized types, nullable suffixes such as
`string?`, and constructor spellings with different capitalization are not
part of the grammar.

## Declarations and document order

The parser is single-pass.

1. A type, enum, or struct must be declared before a type expression or value
   that uses it.
2. A constant reference must name an earlier `const` declaration. A forward
   constant reference is rejected.
3. Every declaration name participates in one namespace. Duplicate
   declarations are rejected. A struct and a constant with the same name are
   reported as a struct/constant conflict.
4. `default` is optional, may occur at most once, must name an earlier
   constant, and must be the final statement. It selects a convenience decode
   target; it does not remove that constant from the root or from named-value
   lookup.

An empty document and a document containing only schema declarations are
valid. The implicit root contains every top-level constant in source order and
contains no struct, type, or enum declarations. The source order of constants
is observable through the document API and retained by canonical document
encoding.

### Struct declarations and instantiation

A struct field must have a type, a default, or both. A typed field without a
default is required. A field with a default is not required. A field whose
effective type is `optional<T>` is optional and may be omitted, but an optional
field cannot have a default. An omitted optional field is absence, not an
explicit `null` value.

An untyped default infers the field type from its value. A typed default is
validated against the declared type. Defaults are applied when a struct is
instantiated and are independently converted for separate instantiations.

`Name{...}` is strict instantiation. Every supplied field must be declared by
the named schema. `Name!{...}` is forced instantiation. It admits unknown
fields, but it does not waive required fields, type checking, or duplicate
field rejection. Unknown forced fields retain their inferred type and are
marked as extras in the document value model. Declared fields precede extras
in the retained object order.

Object-union discriminator metadata is not a struct field or a forced extra.
When a value is validated against a discriminator-required union, the metadata
entry is consumed before branch validation and is excluded from declared fields,
logical object keys, child lookup, map entries, and extras. A forced
instantiation cannot use the metadata key as an extra in a value being validated
against such a union, and an extra cannot replace, override, or duplicate the
metadata entry. Struct instantiations use their nominal struct syntax and do not
carry object-union discriminator metadata.

Both forms use `=` for field assignments, unlike anonymous object values,
which use `:`. A known struct name followed by `{` or `!` is interpreted as a
struct instantiation. An unknown name in either form is an unknown-struct
error, not an anonymous object.

Direct self-reference in a struct is permitted only when a terminating path is
present. `optional`, `array`, and `map` provide such a guard. A union provides
a guard for self-reference when it contains the `null` type. An unguarded
self-reference is rejected. The implementation is single-pass, so mutual
forward recursion is not available.

### Aliases and unions

A type declaration whose right-hand side is not a union creates a named alias
with the declared underlying type. A union right-hand side creates a named
union with distinct identity. Union branches are flattened when a union is
declared and duplicate branch identities are rejected.

For discriminator analysis, aliases and unnamed nested unions are expanded to
their object leaves. An object leaf is a map type or a nominal struct type.
Two object leaves overlap when they can accept the same object value after
nominal validation. Map leaves overlap with one another because each accepts
the same class of anonymous object values. Different nominal struct names do
not overlap because struct validation is nominal, and an object leaf does not
overlap a non-object branch. A union requires a discriminator exactly when its
expanded object leaves contain an overlapping pair. This property belongs to
the union schema and applies whenever an object value is validated against that
union, including values reached through aliases, nested unions, or references.
Therefore, non-object unions, mixed unions with no overlapping object leaves,
disjoint object unions, and ordinary single-match unions do not require a
discriminator.

Each overlapping object leaf must have a stable, non-empty branch label. The
label is the declaration or nominal name of the leaf after expansion, such as
the name of a named map alias or struct. Labels are case-sensitive and unique
within the union. An unnamed or duplicate label makes the discriminator
requiredness invalid at schema validation time. The declaration order of the
expanded leaves is the branch order. No branch-priority rule is introduced.

For a value validated against a union, every branch is tested. Exactly one
branch must accept the value. Zero matches produce a type mismatch; more than
one match produces an ambiguous-type error. For a discriminator-required union
and an object value, the discriminator is applied before ordinary branch
matching. The selected branch must still accept the remaining logical object;
the discriminator never waives ordinary type, field, or extra validation.

### Enums

An enum underlying type is exactly `string` or one of the eight sized integer
types. The declaration may be empty. Each member has an explicit string or
number literal, and both member names and normalized member values must be
unique. A value of an enum type must match one of its explicit members.

Enum members are semantically retained with enum and member identity. A bare
literal is not an enum value unless it is validated in an enum context.

## Values and types

### Value categories

TLPS values have one of these categories:

| Category | Literal forms |
|---|---|
| Null | `null` |
| Boolean | `true`, `false` |
| String | A string literal |
| Number | A number literal |
| Array | An array value |
| Object | An object value or struct instantiation |

An identifier in value position is only a reference to an earlier constant.
Expressions, operators, calls, and arbitrary identifiers are rejected.

### Type descriptions

The built-in types are `any`, `null`, `bool`, `string`, `number`, `int8`,
`int16`, `int32`, `int64`, `uint8`, `uint16`, `uint32`, `uint64`, `float32`,
and `float64`. Composite types are `array<T>`, `map<T>`, `tuple<T...>`, and
`optional<T>`. Named aliases, structs, enums, and unions retain nominal
identity.

`optional<T>` is a field-presence type. It is valid only as the outermost type
of a struct field, cannot contain another optional, and cannot occur
inside another composite or union type. It is not a top-level constant type.
The `null` type is separate and may be used where a value category of null is
required.

### Inference and contextual validation

Untyped scalar values infer `null`, `bool`, `string`, or `number`. A non-empty
array infers `array<T>` when all elements have the same type identity;
otherwise it infers a permanently mixed `array<any>`. A non-empty object
infers `map<T>` under the same rule for its values, or a permanently mixed
`map<any>` when the value identities differ.

Empty arrays and objects require contextual type information. An explicit
`array<T>`, `map<T>`, or compatible tuple context can validate an empty
collection. `any` is not sufficient context for an empty array or object.
Mixed inferred collections cannot later be narrowed to a concrete element
type.

When a value is validated against an explicit type, the value category, all
composite members, tuple length and positions, struct identity, enum member,
union branch, and numeric representation are checked. A type alias validates
against its underlying type while retaining alias identity.

### Object-union discriminator metadata

For a discriminator-required union, an object value must begin with one quoted
object key whose decoded spelling is exactly `$type`. The key is fixed, not
configurable, and matching is case-sensitive. The source key must be the first
object entry, even when the remaining logical entries are otherwise accepted in
their source order. A second `$type` entry is a duplicate object key and is
invalid. A differently cased or differently spelled quoted key does not supply
the discriminator. An unquoted spelling that is not a legal identifier is a
lexical or syntax error under the ordinary lexer rules.

The discriminator value must be a string literal. Its decoded string is compared
exactly with one stable branch label, including case and all decoded characters;
there is no numeric, boolean, or other coercion. An empty string is not valid
because a required branch label is non-empty. Unknown labels are invalid. The
selected label is tested against the remaining object entries, so a label whose
branch rejects those entries is a discriminator mismatch.

The metadata entry is consumed for branch selection and is not a logical object
entry. Consequently, `Keys`, child lookup, inferred map shape, field presence,
extras, and canonical logical-entry ordering do not include `$type`. Its value
and source position remain available as discriminator metadata. A `$type` key
in an ordinary, non-discriminator object is an ordinary object key and follows
the general object rules.

Explicit struct fields use identifier names and therefore cannot declare the
quoted metadata key. A quoted `$type` assignment in strict struct syntax is an
unknown field. In forced struct syntax it is an extra only when the value is not
being validated against a discriminator-required union; it cannot collide with
or supply discriminator metadata in a discriminator-required context.

The schema view of a required union exposes that requiredness, the fixed key,
the expanded branch labels, and their declaration order. The value view exposes
the selected branch label, the union path through named aliases or nested
unions, the exact discriminator string, and its source position. These metadata
properties participate in typed value equality. Logical keys and children
retain their ordinary object meaning and never include `$type`.

### Exact numbers

The parsed `Number` value retains the original valid lexeme, including
separators, exponent spelling, and signed zero. Mathematical equality ignores
those spelling differences and treats equivalent zero forms as equal.

The exact value is used for integer validation. A fractional value is not an
integer. Signed and unsigned ranges are checked before assignment. Floating
conversion must produce a finite value; NaN and infinity are never valid TLPS
values. Float conversion uses the host implementation's IEEE conversion for
the requested width.

The public `Number` operations have these meanings:

| Operation | Behavior |
|---|---|
| `String` | Returns the original lexeme. |
| `Equal` | Compares exact mathematical values. |
| `IsIntegral` | Reports whether the exact value has no fractional component. |
| `Rational` | Returns a copy of the exact rational value. |
| `Canonical` | Returns a normalized finite base-10 spelling when the value has a terminating decimal representation. |
| `Int64`, `Uint64` | Require an exact in-range integer, with unsigned values non-negative. |
| `Float32`, `Float64` | Convert a valid lexeme using the requested floating-point width. |

### References and exposure

References share the immutable parsed value tree internally. Each public
conversion or typed decode receives independent mutable collection values,
so modifying one exposed reference does not modify another. Source positions
for nested keys and values are retained for later diagnostics.

## Diagnostics

### Format and positions

Positioned parse and decode errors start with `tlps: line:column: message`.
When source text is available, the error continues with a blank line, the
offending source line, and a caret. Columns and token offsets are rune-based.
The first source position is line 1, column 1. CRLF advances one line. The
first invalid UTF-8 byte is used for invalid-encoding positions.

The context shape is:

```text
tlps: 1:15: unterminated string literal

  1 | const value = "unterminated
                    ^
```

The context line is source text split at line feeds. The caret begins at the
reported column. Errors generated after parsing a retained document still use
the original nested source positions.

### Lexical and syntax messages

The following lexical messages are emitted verbatim:

| Condition | Message |
|---|---|
| Invalid UTF-8 | `invalid UTF-8` |
| Initial BOM | `UTF-8 byte order mark is not allowed` |
| NUL source character | `NUL character is not allowed in source` |
| Non-ASCII identifier character | `non-ASCII identifier character` |
| Unterminated string | `unterminated string literal` |
| Unterminated block comment | `unterminated block comment` |
| Unescaped string control | `unescaped control character in string literal` |
| Invalid string UTF-8 | `invalid UTF-8 in string literal` |
| Truncated escape | `truncated escape sequence` |
| Truncated numeric escape | `truncated numeric escape` |
| Invalid numeric escape digits | `invalid numeric escape` |
| Non-scalar numeric escape | `numeric escape is not a Unicode scalar value` |
| Unknown escape | `unknown escape sequence` |
| Invalid number | `invalid number literal "..."` |

The parser uses these exact message templates for common structural errors;
`%s` is the token name and `%q` is quoted using the host formatter:

| Condition | Message template |
|---|---|
| Wrong expected token | `expected %s, got %s` |
| Invalid top-level token | `expected const, struct, type, enum, or default declaration, got %s` |
| Invalid value start | `expected literal value, got %s (%q)` |
| Invalid object key | `expected map key, got %s` |
| Invalid struct field name | `expected field name in struct instantiation, got %s` |
| Invalid struct definition field | `expected field name in struct definition, got %s` |
| Missing struct field separator | `expected ';' or '}' after struct field, got %s` |
| Missing struct field type/default | `struct field must have a type or default` |
| Invalid enum member | `expected enum member name, got %s` |
| Enum comma separator | `enum members require semicolon terminators` |
| Invalid value identifier | `expected literal value, got IDENT ("...")` |

### Semantic messages and matching errors

The following cause names identify semantic errors. Their associated
messages are listed below. The Go API supports matching causes with
`errors.Is`.

| Cause | Human-readable message template |
|---|---|
| `ErrDuplicateStructDefinition` | `duplicate struct definition: 'Name'` |
| `ErrDuplicateField` | `duplicate field 'field' in struct 'Name'` |
| `ErrUnknownField` | `field 'field' not defined in struct 'Name'` or `field "field" is not defined in struct Name` |
| `ErrUnknownStruct` | `unknown struct type 'Name' (no struct definition found)` or `unknown struct type 'Name'` |
| `ErrStructConstConflict` | `struct name 'Name' conflicts with existing const` or `const name 'Name' conflicts with existing struct definition` |
| `ErrDuplicateKey` | `duplicate object key 'key'` |
| `ErrDuplicateDeclaration` | `duplicate declaration: Name` or `duplicate const declaration: Name` |
| `ErrDuplicateEnumMember` | `duplicate enum member "member"` or `duplicate enum value in "Enum"` |
| `ErrUnknownType` | `unknown type "Name"`, `type constructor "Name" is not portable`, or a built-in-name conflict message |
| `ErrTypeArity` | Constructor-specific exact-one or tuple-at-least-one message |
| `ErrTypeDepth` | `maximum type expression depth exceeded` |
| `ErrTypeMismatch` | `value of category category cannot be assigned to Type`, `value does not match exactly one branch of Type`, or a more specific validation message |
| `ErrNumericRange` | `number "..." is not an integer`, `number "..." is outside Type range`, or `number "..." cannot be represented as floatN` |
| `ErrEmptyInference` | `empty array requires a contextual array or tuple type` or `empty map requires a contextual map or struct type` |
| `ErrInvalidOptional` | `optional may only be the outermost type of a struct field`, `optional is only valid for struct fields`, or `optional cannot contain optional` |
| `ErrInvalidOptionalDefault` | `optional field "field" cannot have a default` |
| `ErrAmbiguousType` | `value matches multiple branches of Type` |
| `ErrMissingRequiredField` | `missing required field "field" in struct Name` |
| `ErrUnguardedRecursion` | `unguarded self-reference to struct Name in field "field"` |
| `ErrDuplicateBranch` | `duplicate union branch Type in type Name` |

Discriminator diagnostics use the stable `TLPS6009` code. Their causes and
primary positions are:

| Condition | Category and cause | Primary position |
|---|---|---|
| Required metadata is missing, misplaced, wrongly spelled, or has a non-string value | `invalid-discriminator`, `ErrInvalidDiscriminator` | The object opening position for missing or misplaced metadata; the `$type` key position for an invalid value |
| The label is not declared by the union | `unknown-discriminator`, `ErrUnknownDiscriminator` | The object value position |
| The selected branch rejects the remaining logical object | `discriminator-mismatch`, `ErrDiscriminatorMismatch` | The object value position |
| `$type` occurs more than once | `duplicate-key`, `ErrDuplicateKey` | The later key occurrence |

For a union that does not require metadata, the ordinary exact-one matching
rules remain in force. Zero matches use `TLPS6007` and `ErrUnionNoMatch` or the
more specific type-mismatch cause. Multiple matches use `TLPS6008` and
`ErrAmbiguousType`. Discriminator validation does not introduce branch priority
or change these ordinary union outcomes.

Go limit details are listed in the [Go API guide](go-api.md#go-resource-limits). A multi-error
parse result is formatted as `tlps: N errors encountered during parsing:`
followed by each error on a numbered line in discovery order. No invalid
declaration or partially validated value is published in a successful
document.

## Canonical encoding

### Parsed documents

Canonical document encoding emits the complete retained document. It is deterministic
for a given document and has these rules:

1. Declarations are emitted in source order. Empty documents emit zero bytes.
2. Each declaration ends with `\n`. Constants use `const name`, an explicit
   declared type when one was present, ` = `, the value, and `;`.
3. Type declarations use `type Name = Type;`.
4. Struct declarations use four spaces for fields, one field per line, and
   `};` on its own line. Enum declarations use the same layout.
5. The final selector is `default name;`.
6. Comments and source formatting are not emitted.
7. Arrays and anonymous objects are emitted inline with comma-space
   separators. Object entries use `key: value`; struct entries use
   `key = value`.
8. Bare object keys are used when the key is a valid non-reserved identifier;
   all other keys are double-quoted and escaped.
9. Anonymous object and array order is retained. Struct defaults begin in
   schema order, supplied fields replace defaults in place, and supplied
   fields without a default, including forced extras, are appended in supply
   order. Omitted optional fields are not emitted.
10. A discriminator-required anonymous object emits the quoted `$type` metadata
    entry first, followed by its retained logical object entries. The metadata
    is emitted exactly once and is never emitted as a second logical child.
    Struct instantiations retain struct assignment syntax and do not emit
    discriminator metadata.
11. A direct top-level constant reference is emitted as its reference name
    rather than expanded value. Other values retain their parsed structure.
12. Parsed number lexemes are retained. A value typed as `float32` or
    `float64` whose converted value is zero is emitted as `0`.

Canonical encoding followed by parsing and encoding again is byte-idempotent.
The second encoding contains the same discriminator key, quoted label, logical
entry order, and no duplicate metadata entry as the first encoding.



## Resource limits

Implementations may impose finite limits on input, output, nesting, collection
sizes, and validation work. A parse, decode, or encode operation shares its
budget across suboperations. References, struct defaults, and union branch
attempts must not reset the applicable counters. Implementations report limit
failures through their diagnostic APIs.

The [Go API guide](go-api.md#go-resource-limits) documents the Go limits and
their default values.
