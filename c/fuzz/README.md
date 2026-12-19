# C Fuzz Targets

The Clang/libFuzzer targets exercise the lexer, parser, and number marshaler
through the shared deterministic harness. Configure and build them separately
from the regular C project:

```sh
cmake -S c/fuzz -B c/build-fuzz -DCMAKE_BUILD_TYPE=Debug -DCMAKE_C_COMPILER=clang
cmake --build c/build-fuzz --target tlps_fuzz_lexer tlps_fuzz_parser tlps_fuzz_marshal
```

Provide a writable work corpus before the checked-in seeds so generated inputs
and artifacts remain outside `tests/fixtures/fuzz/`:

```sh
work=$(mktemp -d)
for area in lexer parser marshal; do
  mkdir -p "$work/$area"
  c/build-fuzz/tlps_fuzz_$area -runs=0 -artifact_prefix="$work/$area/" "$work/$area" "tests/fixtures/fuzz/$area" || exit 1
done
```

Last reviewed: 2026-12-19
