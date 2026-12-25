# TLPS C Implementation

The C implementation provides the public TLPS C ABI for parsing, inspecting,
and encoding documents.

## Build

The C project requires CMake 3.20 or newer and C17 and C++17 compilers.

```sh
cmake -S c -B c/build -DCMAKE_BUILD_TYPE=Release
cmake --build c/build
```

The library builds as a static archive by default. Set
`-DTLPS_BUILD_SHARED=ON` to build the shared library. The
[C ABI guide](../docs/c-abi.md) describes the public headers, ownership rules,
and compatibility contract.

## Example

`examples/basic.c` is a standalone, runnable demo. It demonstrates parsing
named values, selecting the final default value, reading exact text and number
views, and emitting canonical bytes.

## Tests

Run the C implementation suite with `make test-c` from the repository root.
Specification fixtures and integration corpus checks are included in that
suite; `make test-c-spec` and `make test-c-integration-corpus` run those groups
individually.
