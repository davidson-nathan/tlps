#!/usr/bin/env bash
# Run host-compatible CI checks without installing tools.
set -euo pipefail
cd "$(dirname "$0")/.."
logs=build/tests/logs
mkdir -p "$logs"

check() {
	local name=$1
	shift
	local start=$SECONDS
	if "$@" >"$logs/ci-$name.log" 2>&1; then
		printf ' %-16s PASS %5ss\n' "$name" "$((SECONDS - start))"
	else
		printf ' %-16s FAIL %5ss (log: %s)\n' "$name" "$((SECONDS - start))" "$logs/ci-$name.log" >&2
		tail -n 40 "$logs/ci-$name.log" >&2
		return 1
	fi
}

if command -v go-staticcheck >/dev/null 2>&1; then
	check staticcheck make staticcheck
else
	echo "go-staticcheck unavailable, optional analysis skipped"
fi

check go-format make check-go-format
check fuzz-go make fuzz-go FUZZ_SECONDS=10
if command -v clang >/dev/null 2>&1 && command -v clang++ >/dev/null 2>&1; then
	check fuzz-c make fuzz-c FUZZ_SECONDS=10
	check fuzz-cpp make fuzz-cpp FUZZ_SECONDS=10
	# The Rust fuzz crate uses external tooling dependencies. Use the local cache.
	check fuzz-rust env CARGO_NET_OFFLINE=true make fuzz-rust FUZZ_SECONDS=10
else
	echo "clang or clang++ unavailable, native fuzz smoke skipped"
fi
