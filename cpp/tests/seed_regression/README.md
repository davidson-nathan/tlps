# C++ Seed Regression

The seed regression runner checks the shared
`tests/fixtures/fuzz/{lexer,parser,marshal}/` inputs under fixed resource
budgets. Each input is checked twice, and both runs must produce identical
bounded results. The runner also checks canonical encoding stability and
discovery behavior.

The suite is registered as `tlps_cpp_seed_regression` and
`tlps_cpp_seed_regression_selftest` in CTest. The runner's `--selftest` mode
uses temporary local data and does not modify the shared seed corpus.

Last reviewed: 2026-12-19
