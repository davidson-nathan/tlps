# C ABI

The C implementation is a supported consumer-facing interface for C and C++
applications and for the language bindings. It exposes a stable ABI through
the installed headers in `c/include/tlps/`.

## ABI identity and negotiation

The current ABI version is 1.0. The language contract and public baseline are
`v0.3.0`, and the canonical format version is `v1`. Query
compatibility at runtime with `Tlps_Abi_GetInfo`, `Tlps_Abi_GetVersion`, or
`Tlps_Abi_GetCapabilities`. Use `Tlps_Abi_Negotiate` with the ABI version and
capability bits required by the application. It reports version or capability
mismatches with `TLPS_STATUS_VERSION_MISMATCH` or
`TLPS_STATUS_CAPABILITY_MISMATCH`.

## Headers and inclusion

The installed `include/tlps/` headers are:

| Header | Purpose |
|---|---|
| `abi.h` | ABI identity, statuses, common types, views, and negotiation |
| `allocator.h` | Allocator callbacks and owned-buffer release |
| `document.h` | Contexts, limits, parsing, and document operations |
| `value.h` | Value inspection, exact numbers, and iterators |
| `schema.h` | Declarations, types, fields, enums, and unions |
| `diagnostic.h` | Parse diagnostics and related source spans |
| `encode.h` | Canonical document and value encoding |

Include the headers as `#include <tlps/document.h>` (and other needed
`<tlps/...>` headers) from either C or C++. The public declarations use C
linkage when included from C++.

## Shared library build

The C library builds as a static archive by default. Configure the shared build
with the `TLPS_BUILD_SHARED` CMake option, or from the repository root:

```sh
make build-c-shared
```

This writes the platform shared library (for example
`build/c-shared/libtlps_c.so` on Linux) with library version `1.0` and SONAME
`1` (`VERSION 1.0`, `SOVERSION 1`). Installation places the library under `lib/`, the public headers under
`include/tlps/`, and documentation under `share/doc/tlps-c`.

## Export baseline

[`bindings/abi/exports.txt`](../bindings/abi/exports.txt) records the supported
exported functions: 94 symbols that match the `TLPS_API` declarations in the
installed headers. Consumers and language bindings should call only these
symbols. Other symbols are outside the supported ABI.

## Lifetime and allocation

A context owns resources used to create documents. A successful document owns
a private copy of its input and semantic storage. Values, schema objects,
types, declarations, fields, enum members, iterators, and views obtained from a
document are borrowed and remain valid only until that document is released.
Release a document before its context. Text and byte views are length-delimited,
not NUL-terminated.

The allocator supplied at context creation is copied and used for that
context's owned allocations. Its callbacks and user data must remain valid
until all objects created by that context have been released. Release owned
buffers with the matching allocator. In particular,
`Tlps_Value_CopyNumber` output is released with
`Tlps_Allocator_ReleaseBuffer`, while encoded buffers are released with
`Tlps_EncodedBuffer_Release`.

To select a default while encoding an existing document, call
`Tlps_Document_EncodeWithDefault` with the name of an existing constant.
It replaces any previous selector in the output and writes the selected
declaration last. Query the required size with a null destination and zero
capacity, then call again with a buffer of that size. A missing name returns
`TLPS_STATUS_NOT_FOUND`. The source document remains unchanged.

For native values, `Tlps_EncodeNativeValue` accepts a borrowed
`Tlps_NativeValue` tree and a constant name. Set `select_default` to
`TLPS_TRUE` to append the selector. Empty arrays and objects use the supplied
`element_type`, or `any` when it is null. Represent null with
`TLPS_VALUE_NULL` and an empty collection with its collection category and
zero count. Map entries must have unique keys sorted by UTF-8 bytes.
The same size-query and caller-buffer rules apply.

## Threading and reentrancy

The ABI is synchronous and performs no background work:

- Library functions run on the calling thread and do not spawn threads.
- A context and the objects it creates must not be mutated concurrently. Use
  each context, its allocator, and its documents from one thread at a time.
- Separate contexts may be used concurrently from different threads.
- Parse callbacks run on the parsing thread. The callback destination is
  temporary and must not be retained.
- Allocator callbacks run synchronously on the calling thread. Shared callback
  state is the consumer's synchronization responsibility.
- Violations of the threading contract may report
  `TLPS_STATUS_THREAD_VIOLATION`.

Reentrant use of a context from inside its own callback is not documented as
supported.

## Extensible records

Public option, information, and result records include a `struct_size` field.
Initialize options with their corresponding `*_Init` function when available,
or set `struct_size` to `sizeof(record)` before calling APIs that fill or accept
the record. The ABI supports appropriately sized extended records. Callers
should not depend on reserved fields or bytes beyond the documented members.

## Exact numbers

Number values preserve their source spelling. `Tlps_Value_GetNumber` returns a
borrowed view of the exact lexeme, and `Tlps_Value_CopyNumber` returns a copied
owned buffer. Consumers that require numeric conversion should apply explicit
range and precision checks rather than assuming parsing converts values to a
machine number. Canonical encoding is deterministic and preserves exact number
lexemes.

## Compatibility and versioning

The public header declarations, record layouts, function behavior, and ABI
version define compatibility. Negotiate the ABI major and minor versions and
required capability bits through the public API. A major ABI change requires consumer-visible version
negotiation. Capabilities identify optional functionality. The
ABI version and capability bits are the supported runtime compatibility
mechanism.
