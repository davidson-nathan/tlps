#!/usr/bin/env bash
# Build and verify host release artifacts without publishing.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
mode=${1:-all}
case "$mode" in all | native | package | vscode) ;; *)
	echo "usage: $0 [all|native|package|vscode]" >&2
	exit 2
	;;
esac
mkdir -p build/ci
run=$(mktemp -d "$root/build/ci/run.XXXXXX")
consumer=$(mktemp -d)
trap 'rm -rf "$consumer"' EXIT
mkdir -p "$run/logs" "$run/packages"

check() {
	local name=$1
	shift
	local start=$SECONDS
	"$@" >"$run/logs/$name.log" 2>&1 &
	local pid=$!
	if wait "$pid"; then
		printf ' %-20s PASS %5ss\n' "$name" "$((SECONDS - start))"
	else
		printf ' %-20s FAIL (log: %s)\n' "$name" "$run/logs/$name.log" >&2
		tail -n 40 "$run/logs/$name.log" >&2
		return 1
	fi
}

checksum() {
	(cd "$run/packages" && shasum -a 256 "$(basename "$1")" >"$(basename "$1").sha256" &&
		shasum -a 256 -c "$(basename "$1").sha256")
}

package_consumer() {
	TLPS_NPM_OUTPUT="$run/packages" npm_config_offline=true node tools/package-release.mjs
	local version
	version=$(node -p "require('./build/npm/package.json').version")
	local archives=("$run/packages/tlps-npm-$version.tgz")
	[[ ${#archives[@]} == 1 && -s ${archives[0]} ]]
	checksum "${archives[0]}"
	printf '{"private":true,"type":"module"}\n' >"$consumer/package.json"
	cp "$root/bindings/javascript/examples/basic.ts" "$consumer/example.mts"
	(
		cd "$consumer"
		npm install --offline --ignore-scripts --no-save --package-lock=false --no-audit --no-fund "${archives[0]}"
		tsc --strict --target ES2022 --lib ES2022,ESNext.Disposable,DOM --module NodeNext --moduleResolution NodeNext --outDir out example.mts
		cd "$root"
		node "$consumer/out/example.mjs" >"$run/npm-example.stdout"
	)
	diff -u "$root/tests/fixtures/examples/javascript/basic.stdout" "$run/npm-example.stdout"
}

native_consumer() {
	cmake -S c -B "$run/build-c" -DCMAKE_BUILD_TYPE=Release -DTLPS_BUILD_SHARED=ON -DBUILD_TESTING=OFF
	cmake --build "$run/build-c" --config Release --target tlps_c
	cmake --install "$run/build-c" --config Release --prefix "$run/sdk"
	cmake -S cpp -B "$run/build-cpp" -DCMAKE_BUILD_TYPE=Release -DBUILD_TESTING=OFF
	cmake --build "$run/build-cpp" --config Release --target tlps_cpp
	cmake --install "$run/build-cpp" --config Release --prefix "$run/sdk"
	local system_name machine_name archive
	system_name=$(uname -s)
	machine_name=$(uname -m)
	archive="$run/packages/tlps-sdk-$system_name-$machine_name.tar.gz"
	tar -czf "$archive" -C "$run/sdk" .
	checksum "$archive"
	mkdir "$run/extracted"
	tar -xzf "$archive" -C "$run/extracted"
	local sdk="$run/extracted"
	cc -std=c11 -DTLPS_BUILD_SHARED=1 -I"$sdk/include" c/examples/basic.c \
		-L"$sdk/lib" -ltlps_c -Wl,-rpath,"$sdk/lib" -o "$run/c-consumer"
	c++ -std=c++20 -I"$sdk/include" cpp/examples/canonical.cpp \
		"$sdk/lib/libtlps_cpp.a" -o "$run/cpp-consumer"
	"$run/c-consumer" >"$run/c.stdout"
	"$run/cpp-consumer" >"$run/cpp.stdout"
	diff -u tests/fixtures/examples/c/basic.stdout "$run/c.stdout"
	diff -u tests/fixtures/examples/cpp/canonical.stdout "$run/cpp.stdout"
}

printf 'TLPS release checks\n'
if [[ $mode == all || $mode == native ]]; then
	check native-sdk native_consumer
fi
if [[ $mode == all || $mode == package ]]; then
	check npm-consumer package_consumer
fi
if [[ $mode == all || $mode == vscode ]]; then
	if [[ -x editors/vscode/node_modules/.bin/vsce ]]; then
		check vscode make package-vscode
	else
		printf ' %-20s SKIP (vsce is not installed)\n' vscode
	fi
fi
printf ' Artifacts            %s\n' "$run"
