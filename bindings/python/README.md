# TLPS Python binding

The Python package uses only the standard library and the public `libtlps_c`
ABI. Build the shared library from the repository root with `make
build-c-shared`, then run `make test-bindings-python`.

`Context` owns parse operations and documents must be closed before their
context. Both support context managers. `Document.to_python()` returns ordered
Python mappings and lists; numeric values are exact `Number` instances.
`Number` provides checked integer and floating conversions. `decode(value,
type)` converts generic values to Python dataclasses and standard typing
containers. The package targets Python 3.9 or newer and preserves the TLPS
v0.3.0 public baseline and v0.4.0-target language contract.

Last reviewed: 2026-12-19
