# CLI build and release settings

Release builds may set `TLPS_VERSION`, `TLPS_SPEC_VERSION`, and
`TLPS_API_REVISION` as make variables. The compatibility defaults are
specification `v0.3.0` and Go API revision
`ff34bf2198bed34a1c8f35e80c29330a281b1600`. The root module uses the checked-out
`go/` library through a local replacement, so builds require both module trees.
`make check-go-modules` checks that the root graph contains only the CLI and
local library modules and that the library graph contains only itself.

Run `make test-cli` for CLI tests and `make fuzz-cli` for bounded fuzzing.
Regression cases are under `cmd/tlps/tests/fixtures/regression/`.
