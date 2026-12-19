# C Seed Regression Tests

`runner.c` checks the shared lexer, parser, and marshal seed files twice and
requires stable accepted outcomes. The `--promote` option copies a reviewed
input into the shared seed directory:

```text
./c/build/tlps_seed_regression_test --promote lexer SOURCE IDENTITY
```

`syntax_probe.c` checks syntax recovery and source reconstruction for parser
seeds and focused local cases.

Last reviewed: 2026-12-19
