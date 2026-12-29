# TLPS Bindings

The Python and JavaScript/TypeScript bindings use the public
[C ABI](../docs/c-abi.md). Each package provides its own language interface
and conversion utilities.

## Shared library prerequisite

Bindings load the shared C ABI library, never the static archive. Build it from
the repository root:

```sh
make build-c-shared
```

The target configures `c/` with `-DTLPS_BUILD_SHARED=ON` and writes
`build/c-shared/libtlps_c.so` with library version `1.0` and SONAME `1`. The
ABI is major 1, minor 0. The Python binding searches that directory for
`libtlps_c.so`, `libtlps_c.dylib`, or `tlps_c.dll`; the JavaScript native addon
links the shared C ABI library at build time. Negotiate the ABI at runtime with
`Tlps_Abi_Negotiate` instead of inferring compatibility from the filename.

## Packages

| Package                   | Directory                    | Name and version        | Runtime                                                                                              |
| ------------------------- | ---------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------- |
| Python                    | [`python/`](python/)         | `tlps` 0.3.0            | Python 3.9+, standard library `ctypes`                                                               |
| JavaScript and TypeScript | [`javascript/`](javascript/) | `@nathansan/tlps` 0.3.0 | Node.js, Bun, Deno with Node-API, or browser/Web Worker Wasm; ESM and TypeScript declarations/codecs |

- **Python** (`python/tlps/`): `Context` and `Document` with context managers,
  `Document.to_python()`, exact `Number` values, and `decode(value, type)` for
  dataclasses and standard typing containers. `py.typed` marks the package as
  typed.
- **JavaScript and TypeScript** (`javascript/src/`): one package root serves
  both audiences and exposes `parse`, `parseStream`, `canonical`, `Context`,
  `Document`, `Value`, `Schema`, `TlpsNumber`, structured diagnostic errors,
  the `t` codec namespace, `decodeTyped`, and type guards. Prebuilt addons
  target `linux-x64-gnu`, `linux-arm64-gnu`, `darwin-arm64`, `darwin-x64`, and `win32-x64`; musl
  Linux is unsupported for the native backend. The browser backend uses
  WebAssembly. See the [JavaScript guide](javascript/README.md) for
  initialization and Deno permissions. The Node-API addon lives in
  `javascript/native/`.

## Editor integration

The [Visual Studio Code extension](../editors/vscode/README.md) uses the
JavaScript binding's native packages.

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
