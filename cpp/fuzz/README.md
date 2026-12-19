# C++ libFuzzer targets

The C++ implementation provides independent `lexer`, `parser`, and `marshal`
libFuzzer targets. Each target sends raw input to the same harness used by the
deterministic seed regression runner. The harness applies its category check
twice and fails if either run is rejected or the classifications differ.

Configure with Clang in a separate build tree:

```sh
cmake -S cpp/fuzz -B cpp/build-fuzz -DCMAKE_BUILD_TYPE=Debug \
  -DCMAKE_CXX_COMPILER=clang++
cmake --build cpp/build-fuzz \
  --target tlps_cpp_fuzz_lexer tlps_cpp_fuzz_parser tlps_cpp_fuzz_marshal
```

Run targets with a writable work corpus before the checked-in seed corpus.
libFuzzer writes generated inputs and artifacts only to the work directory:

```sh
work=$(mktemp -d)
for area in lexer parser marshal; do
  mkdir -p "$work/$area"
  cpp/build-fuzz/tlps_cpp_fuzz_$area -runs=0 \
    -artifact_prefix="$work/$area/" "$work/$area" "tests/fixtures/fuzz/$area" || exit 1
done
```

The fuzz configuration instruments the implementation and harness with
`-fsanitize=fuzzer-no-link`, then links each target with
`-fsanitize=fuzzer`. It is isolated from `cpp/CMakeLists.txt`, so ordinary
builds and tests do not require Clang or libFuzzer.

Last reviewed: 2026-12-19
