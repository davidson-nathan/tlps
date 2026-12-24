# TLPS Bindings

Secondary-language bindings use only the supported public C ABI owned by
`c/`. See [`../docs/c-abi.md`](../docs/c-abi.md) for the C consumer contract.
They do not share parser code with any native implementation. Language
conformance is defined by the shared fixtures under `tests/fixtures/spec/`;
binding projects own their language-specific tests and conversion layers.

The shared fixture formats and maintenance rules are documented in
[`../tests/fixtures/README.md`](../tests/fixtures/README.md).

## Shared library prerequisite

Bindings load the shared C ABI library, never the static archive. Build it from
the repository root:

```sh
make build-c-shared
```

The target configures `c/` with `-DTLPS_BUILD_SHARED=ON` and writes
`c/build-shared/libtlps_c.so` with library version `1.0` and SONAME `1`. The
ABI is major 1, minor 0. The Python binding searches that directory for
`libtlps_c.so`, `libtlps_c.dylib`, or `tlps_c.dll`; the JavaScript native addon
links the shared C ABI library at build time. Negotiate the ABI at runtime with
`Tlps_Abi_Negotiate` instead of inferring compatibility from the filename.

## ABI export baseline

[`abi/exports.txt`](abi/exports.txt) lists the supported exported symbols: the
94 `Tlps_*` functions declared by the public headers in `c/include/tlps/`.
Bindings must call only these symbols and must not include implementation
headers or link private implementation objects.

## Packages

| Package | Directory | Name and version | Runtime | Tests |
|---|---|---|---|---|
| Python | [`python/`](python/) | `tlps` 0.3.0 | Python 3.9+, standard library `ctypes` | `python/tests/` |
| JavaScript and TypeScript | [`javascript/`](javascript/) | `@nathansan/tlps` 0.1.0 | Node.js 24+ with Node-API, ESM runtime and TypeScript declarations/codecs | `javascript/tests/` |

- **Python** (`python/tlps/`): `Context` and `Document` with context managers,
  `Document.to_python()`, exact `Number` values, and `decode(value, type)` for
  dataclasses and standard typing containers. `py.typed` marks the package as
  typed.
- **JavaScript and TypeScript** (`javascript/src/`): one package root serves
  both audiences and exposes `parse`, `parseStream`, `canonical`, `Context`,
  `Document`, `Value`, `Schema`, `TlpsNumber`, structured diagnostic errors,
  the `t` codec namespace, `decodeTyped`, and type guards. Prebuilt addons
  target `linux-x64-gnu`, `linux-arm64-gnu`, `darwin-arm64`, `darwin-x64`, and `win32-x64`; musl
  Linux is unsupported. The Node-API addon lives in `javascript/native/`.

## Editor integration

The Visual Studio Code extension is maintained separately under
[`../editors/vscode/`](../editors/vscode/). Its native engine packaging uses the
JavaScript binding prebuilds, so extension VSIX packaging depends on the
corresponding files under `javascript/prebuilds/`. See the
[extension guide](../editors/vscode/README.md) for editor features and supported
targets, and its [development guide](../editors/vscode/DEVELOPMENT.md) for
package and test commands.

## Build and test

All targets run from the repository root:

| Target | Command |
|---|---|
| Shared library | `make build-c-shared` |
| ABI contract tests (build) | `make build-bindings-abi` |
| ABI contract tests (run) | `make test-bindings-abi` |
| JavaScript addon (build) | `make build-bindings-js` |
| JavaScript suite | `make test-bindings-js` |
| JavaScript addon smoke check | `make test-bindings-js-native` |
| Python suite | `make test-bindings-python` |
| Typed API suite | `make test-bindings-typed` |
| Declaration check | `make typecheck-bindings` |

`test-bindings-abi` builds the shared library and runs the C ABI contract and
lifecycle tests from `tests/abi_contract.c` and `tests/abi_lifecycle.c`.
`test-bindings-python` and `test-bindings-js` build their native dependencies
first; the Python target sets `PYTHONPATH=bindings/python`. The typed API tests
run as part of `make test-bindings-typed`, and `make typecheck-bindings` checks
the package declarations with `tsc --noEmit`.

Last reviewed: 2026-12-21

## Contract guides

| Guide | Scope |
|---|---|
| [`ABI-COMPATIBILITY.md`](ABI-COMPATIBILITY.md) | ABI version, capability negotiation, extensible records, readiness vocabulary |
| [`AUTHORING.md`](AUTHORING.md) | Ownership, nullability, input, threading, type conversion, readiness levels |
| [`ERROR-MAPPINGS.md`](ERROR-MAPPINGS.md) | `Tlps_Status` to host-language error categories, diagnostics |
| [`OWNERSHIP.md`](OWNERSHIP.md) | Creator/release pairs, borrowed handles, allocator lifetime |
| [`TYPE-MAPPINGS.md`](TYPE-MAPPINGS.md) | ABI scalar widths, TLPS value to host representation, union metadata |

## Threading and reentrancy

Bindings inherit the C ABI threading contract and add no synchronization of
their own; their wrappers contain no locks.

- Calls are synchronous. The library starts no background threads and delivers
  no asynchronous callbacks.
- A context, its allocator, and the documents derived from it must not be used
  or released concurrently. Confine each handle chain to one thread at a time.
- Separate contexts may be used concurrently on different threads.
- Callback input runs on the caller's thread; the callback destination is
  valid only for the callback duration.
- Callback and allocator user data synchronization is the consumer's
  responsibility.
- Python `Context` and `Document`, JavaScript `Context` and `Document`, and the
  TypeScript codecs over them are not thread-safe wrappers around these
  handles.

## Readiness

The readiness vocabulary is `experimental`, `alpha-complete`, and
`release-complete` (see [`AUTHORING.md`](AUTHORING.md)). No binding in this
repository is declared `release-complete`: fixture conformance is exercised by
the specification test files, but this document does not claim that any suite
passed. The packages implement core type mapping and lifecycle coverage; until
their `make` suites pass on the target platform, treat them as `experimental`
rather than `alpha-complete`. Passing the ABI contract tests validates the C
ABI surface, not a specific language binding.

Last reviewed: 2026-12-19
