# Root orchestration for the native TLPS implementations.

GO := go
GOFMT ?= $(shell $(GO) env GOROOT)/bin/gofmt
TLPS_BIN ?= bin/tlps
TLPS_VERSION ?= v0.3.3
TLPS_SPEC_VERSION ?= v0.3.0
TLPS_API_REVISION ?= 08e63464f017b2f521098becf9a84275fdcac49a
PYTHON ?= python3
VERBOSE ?= 0
GO_DIR := go
CMAKE := cmake
C_BUILD_DIR := build/c
CPP_BUILD_DIR := build/cpp
C_FUZZ_BUILD_DIR := build/fuzz/c
CPP_FUZZ_BUILD_DIR := build/fuzz/cpp
FUZZ_WORK_DIR := build/fuzz/work
FUZZ_SEED_DIR := tests/fixtures/fuzz
FUZZ_TARGETS := lexer parser marshal
FUZZ_SECONDS ?= 300
FUZZ_SANITIZERS ?= address,undefined
FUZZ_SANITIZE_FLAGS = $(if $(FUZZ_SANITIZERS),-fsanitize=$(FUZZ_SANITIZERS))
FUZZ_RUST_FLAGS ?= -C passes=sancov-module -C llvm-args=-sanitizer-coverage-level=4 -C llvm-args=-sanitizer-coverage-inline-8bit-counters -C llvm-args=-sanitizer-coverage-pc-table -C llvm-args=-sanitizer-coverage-trace-compares
CLANG ?= clang
CLANGXX ?= clang++
CLANG_FORMAT ?= clang-format
CPP_FORMAT_DIRS := cpp/ast cpp/examples cpp/fuzz cpp/include cpp/internal cpp/lexer cpp/parser cpp/resolver cpp/tests
CPP_FORMAT_FILES := $(wildcard cpp/*.cpp cpp/*.hpp cpp/*.h) $(shell find $(CPP_FORMAT_DIRS) -type f \( -name '*.cpp' -o -name '*.hpp' -o -name '*.h' \) -print)

.DEFAULT_GOAL := test

.PHONY: all build build-all build-go build-cli build-c build-c-shared build-bindings build-bindings-abi build-bindings-js build-c-spec build-c-integration-corpus build-cpp build-rust typecheck-bindings package-bindings test-bindings-js-package test-bindings-pack package-vscode check-go-modules
all: test

build: build-all

build-all: build-go build-cli build-c build-cpp build-rust

build-go:
	$(GO) -C $(GO_DIR) build ./...

build-cli:
	mkdir -p $(dir $(TLPS_BIN))
	$(GO) build -ldflags "-X main.buildVersion=$(TLPS_VERSION) -X main.specificationVersion=$(TLPS_SPEC_VERSION) -X main.apiRevision=$(TLPS_API_REVISION)" -o $(TLPS_BIN) ./cmd/tlps

build-c:
	$(CMAKE) -S c -B $(C_BUILD_DIR) -DCMAKE_BUILD_TYPE=Release
	$(CMAKE) --build $(C_BUILD_DIR)

build-c-shared:
	$(CMAKE) -S c -B build/c-shared -DCMAKE_BUILD_TYPE=Release -DTLPS_BUILD_SHARED=ON
	$(CMAKE) --build build/c-shared

build-bindings-abi: build-c-shared
	$(CMAKE) -S bindings/tests -B build/bindings/tests -DTLPS_SHARED_LIBRARY=$(CURDIR)/build/c-shared/libtlps_c.so
	$(CMAKE) --build build/bindings/tests

build-bindings-js:
	node bindings/javascript/scripts/build-prebuild.mjs

typecheck-bindings:
	@if ! command -v tsc >/dev/null 2>&1; then \
		printf '%s\n' 'tsc is required for JavaScript package declaration checks' >&2; \
		exit 127; \
	fi
	tsc --noEmit -p bindings/javascript/tsconfig.json

package-bindings: build-bindings-js
	node tools/package-release.mjs

build-bindings: build-bindings-abi build-bindings-js

build-c-spec:
	$(CMAKE) -S c -B $(C_BUILD_DIR) -DCMAKE_BUILD_TYPE=Debug
	$(CMAKE) --build $(C_BUILD_DIR) --target tlps_spec_runner_selftest tlps_spec_all_test

build-c-integration-corpus:
	$(CMAKE) -S c -B $(C_BUILD_DIR) -DCMAKE_BUILD_TYPE=Debug
	$(CMAKE) --build $(C_BUILD_DIR) --target tlps_integration_seed_corpus_test tlps_integration_syntax_probe_test

build-cpp:
	$(CMAKE) -S cpp -B $(CPP_BUILD_DIR) -DCMAKE_BUILD_TYPE=Release
	$(CMAKE) --build $(CPP_BUILD_DIR)

build-rust:
	@if test -f rust/Cargo.toml; then cargo build --manifest-path rust/Cargo.toml; fi

.PHONY: test test-all test-go test-cli test-c test-c-shared test-bindings test-bindings-abi test-bindings-python test-bindings-js test-bindings-js-native test-bindings-typed test-bindings-js-package test-bindings-js-package-local test-bindings-pack test-c-spec test-c-integration-corpus test-cpp test-rust test-short test-coverage test-vscode
test: test-all

test-all:
	@$(PYTHON) scripts/test-report.py --make "$(MAKE)" $(if $(filter 1,$(VERBOSE)),--verbose,)

.PHONY: test-native test-c-local test-python-local test-javascript-local
test-native: test-go test-c test-cpp test-rust

.PHONY: check-go-release
check-go-release:
	GO="$(GO)" $(PYTHON) -B scripts/check-go-release.py

test-go: test-cli check-go-release
	$(GO) -C $(GO_DIR) test -race -count=1 ./...

test-cli:
	$(GO) test -race -count=1 ./cmd/tlps/...

test-c:
	$(CMAKE) -S c -B $(C_BUILD_DIR) -DCMAKE_BUILD_TYPE=Debug
	$(CMAKE) --build $(C_BUILD_DIR)
	ctest --test-dir $(C_BUILD_DIR) --output-on-failure

test-c-shared: build-c-shared
	ctest --test-dir build/c-shared -R '^tlps_(abi|public_api|api_views|encoding|memory_safety)$$' --output-on-failure

test-bindings-abi: build-bindings-abi
	ctest --test-dir build/bindings/tests --output-on-failure

test-bindings-python: build-c-shared
	PYTHONPATH=bindings/python python3 -B -m unittest discover -s bindings/python/tests -t bindings/python -v

test-bindings-js: build-bindings-js
	node --test bindings/javascript/tests/abi.test.mjs bindings/javascript/tests/build-prebuild.test.mjs bindings/javascript/tests/convert.test.mjs bindings/javascript/tests/encode.test.mjs bindings/javascript/tests/errors.test.mjs bindings/javascript/tests/lifecycle.test.mjs bindings/javascript/tests/native-loader.test.mjs bindings/javascript/tests/numbers.test.mjs
	node --test bindings/javascript/tests/spec.test.mjs

test-bindings-js-native: build-bindings-js
	node --input-type=module -e 'import { native } from "./bindings/javascript/src/native.mjs"; const i = native.abiGetInfo(); if (i.abiVersion.major !== 1 || i.abiVersion.minor !== 0) process.exit(1);'

test-bindings-js-package:
	node --test bindings/javascript/tests/package.test.mjs

# The release target above requires artifacts from every platform.
test-bindings-js-package-local: build-bindings-js
	node tools/package-release.mjs --no-pack
	node --test --test-skip-pattern='all platforms' bindings/javascript/tests/package.test.mjs

test-bindings-pack: test-bindings-js-package

test-bindings-typed:
	node --test bindings/javascript/tests/types.test.ts bindings/javascript/tests/codec.test.ts bindings/javascript/tests/spec.test.ts

# VS Code extension. Provision development dependencies with npm ci in editors/vscode.
# Set HOST=1 to run extension-host tests instead of unit tests.
# Set VS_CODE_TARGET=all to package every target with prepared native prebuilds.
test-vscode: build-bindings-js
	npm --prefix editors/vscode run compile
	npm --prefix editors/vscode run test:compile
ifeq ($(HOST),1)
	node editors/vscode/out-test/test/run-host.js
else
	node --test editors/vscode/out-test/test/*.test.js
endif

package-vscode: build-bindings-js
ifeq ($(VS_CODE_TARGET),all)
	@for target in linux-x64 linux-arm64 darwin-x64 darwin-arm64 win32-x64; do \
		node editors/vscode/package.mjs --target "$$target" $(if $(VS_CODE_VERSION),--version $(VS_CODE_VERSION),) || exit 1; \
	done
else
	node editors/vscode/package.mjs $(if $(VS_CODE_TARGET),--target $(VS_CODE_TARGET),) $(if $(VS_CODE_VERSION),--version $(VS_CODE_VERSION),)
endif

test-bindings: build-bindings test-bindings-abi test-bindings-python test-bindings-js test-bindings-js-native typecheck-bindings test-bindings-typed test-bindings-js-package-local

test-c-spec: build-c-spec
	ctest --test-dir $(C_BUILD_DIR) -R '^tlps_spec_' --output-on-failure

test-c-integration-corpus: build-c-integration-corpus
	ctest --test-dir $(C_BUILD_DIR) -R '^tlps_integration_(seed_corpus|syntax_probe)' --output-on-failure

test-cpp:
	$(CMAKE) -S cpp -B $(CPP_BUILD_DIR) -DCMAKE_BUILD_TYPE=Debug
	$(CMAKE) --build $(CPP_BUILD_DIR)
	ctest --test-dir $(CPP_BUILD_DIR) --output-on-failure

test-rust:
	@if test -f rust/Cargo.toml; then cargo test --manifest-path rust/Cargo.toml; fi

test-short:
	$(GO) -C $(GO_DIR) test -short ./...

test-coverage:
	mkdir -p coverage
	$(GO) -C $(GO_DIR) test -race -coverprofile=../coverage/coverage.out -covermode=atomic ./...
	$(GO) -C $(GO_DIR) tool cover -html=../coverage/coverage.out -o ../coverage/coverage.html

.PHONY: fuzz fuzz-smoke fuzz-go fuzz-cli fuzz-c fuzz-cpp fuzz-rust
fuzz: fuzz-go fuzz-cli fuzz-c fuzz-cpp fuzz-rust

FUZZ_SMOKE_SECONDS ?= 10
fuzz-smoke:
	$(MAKE) fuzz FUZZ_SECONDS=$(FUZZ_SMOKE_SECONDS) FUZZ_TLPS_SECONDS=$(FUZZ_SMOKE_SECONDS)

fuzz-go:
	@mkdir -p $(FUZZ_WORK_DIR)/go
	$(GO) -C $(GO_DIR) test ./fuzz -run '^$$' -fuzz '^FuzzLexer$$' -fuzztime $(FUZZ_SECONDS)s -parallel=2 -test.fuzzcachedir=$(CURDIR)/$(FUZZ_WORK_DIR)/go
	$(GO) -C $(GO_DIR) test ./fuzz -run '^$$' -fuzz '^FuzzParser$$' -fuzztime $(FUZZ_SECONDS)s -parallel=2 -test.fuzzcachedir=$(CURDIR)/$(FUZZ_WORK_DIR)/go
	$(GO) -C $(GO_DIR) test ./fuzz -run '^$$' -fuzz '^FuzzMarshal$$' -fuzztime $(FUZZ_SECONDS)s -parallel=2 -test.fuzzcachedir=$(CURDIR)/$(FUZZ_WORK_DIR)/go

FUZZ_TLPS_SECONDS ?= 5
fuzz-cli:
	$(GO) test ./cmd/tlps/query -run '^$$' -fuzz '^FuzzParseQuery$$' -fuzztime=$(FUZZ_TLPS_SECONDS)s
	$(GO) test ./cmd/tlps/query -run '^$$' -fuzz '^FuzzEvalBoundedProgram$$' -fuzztime=$(FUZZ_TLPS_SECONDS)s
	$(GO) test ./cmd/tlps/view -run '^$$' -fuzz '^FuzzConvert$$' -fuzztime=$(FUZZ_TLPS_SECONDS)s
	$(GO) test ./cmd/tlps/view -run '^$$' -fuzz '^FuzzParsePublicLibraryBytes$$' -fuzztime=$(FUZZ_TLPS_SECONDS)s
	$(GO) test ./cmd/tlps -run '^$$' -fuzz '^FuzzCLIArguments$$' -fuzztime=$(FUZZ_TLPS_SECONDS)s
	$(GO) test ./cmd/tlps -run '^$$' -fuzz '^FuzzParseTLPSCanonicalRoundTrip$$' -fuzztime=$(FUZZ_TLPS_SECONDS)s

fuzz-c:
	$(CMAKE) -S c/fuzz -B $(C_FUZZ_BUILD_DIR) -DCMAKE_BUILD_TYPE=Debug \
		-DCMAKE_C_COMPILER=$(CLANG) -DCMAKE_CXX_COMPILER=$(CLANGXX) \
		-DCMAKE_C_FLAGS="$(FUZZ_SANITIZE_FLAGS)" \
		-DCMAKE_CXX_FLAGS="$(FUZZ_SANITIZE_FLAGS)" \
		-DCMAKE_EXE_LINKER_FLAGS="$(FUZZ_SANITIZE_FLAGS)"
	$(CMAKE) --build $(C_FUZZ_BUILD_DIR) --target tlps_fuzz_lexer tlps_fuzz_parser tlps_fuzz_marshal
	@for target in $(FUZZ_TARGETS); do \
		mkdir -p "$(FUZZ_WORK_DIR)/c/$$target" || exit 1; \
		"$(C_FUZZ_BUILD_DIR)/tlps_fuzz_$$target" \
			-artifact_prefix="$(FUZZ_WORK_DIR)/c/$$target/" \
			-max_total_time=$(FUZZ_SECONDS) \
			"$(FUZZ_WORK_DIR)/c/$$target" "$(FUZZ_SEED_DIR)/$$target" || exit 1; \
	done

fuzz-cpp:
	$(CMAKE) -S cpp/fuzz -B $(CPP_FUZZ_BUILD_DIR) -DCMAKE_BUILD_TYPE=Debug \
		-DCMAKE_CXX_COMPILER=$(CLANGXX) \
		-DCMAKE_CXX_FLAGS="$(FUZZ_SANITIZE_FLAGS)" \
		-DCMAKE_EXE_LINKER_FLAGS="$(FUZZ_SANITIZE_FLAGS)"
	$(CMAKE) --build $(CPP_FUZZ_BUILD_DIR) --target tlps_cpp_fuzz_lexer tlps_cpp_fuzz_parser tlps_cpp_fuzz_marshal
	@for target in $(FUZZ_TARGETS); do \
		mkdir -p "$(FUZZ_WORK_DIR)/cpp/$$target" || exit 1; \
		"$(CPP_FUZZ_BUILD_DIR)/tlps_cpp_fuzz_$$target" \
			-artifact_prefix="$(FUZZ_WORK_DIR)/cpp/$$target/" \
			-max_total_time=$(FUZZ_SECONDS) \
			"$(FUZZ_WORK_DIR)/cpp/$$target" "$(FUZZ_SEED_DIR)/$$target" || exit 1; \
	done

fuzz-rust:
	@host=$$(rustc -vV | sed -n 's/^host: //p'); \
	test -n "$$host" || { echo 'Unable to determine Rust host target' >&2; exit 1; }; \
	for target in $(FUZZ_TARGETS); do \
		mkdir -p "$(FUZZ_WORK_DIR)/rust/$$target" || exit 1; \
		CC="$(CLANG)" CXX="$(CLANGXX)" RUSTFLAGS="$(FUZZ_RUST_FLAGS)" cargo run --release --target "$$host" \
			--manifest-path rust/fuzz/Cargo.toml --bin "$$target" -- \
			-artifact_prefix="$(FUZZ_WORK_DIR)/rust/$$target/" \
			-max_total_time=$(FUZZ_SECONDS) \
			"$(FUZZ_WORK_DIR)/rust/$$target" "$(FUZZ_SEED_DIR)/$$target" || exit 1; \
	done

.PHONY: fmt check-go-format fmt-cpp check-cpp-format vet staticcheck check clean help
fmt:
	$(GO) -C $(GO_DIR) fmt ./...
	$(GO) fmt ./cmd/tlps/...

check-go-format:
	@unformatted=$$(find . \
		\( -type d \( -name .git -o -name vendor -o -name node_modules \
		-o -name build -o -name 'build-*' -o -name target -o -name dist \
		-o -name .devstate-recovery -o -path './tmp' \) -prune \) \
		-o -type f -name '*.go' -print0 | xargs -0 $(GOFMT) -l); \
	if test -n "$$unformatted"; then \
		printf '%s\n' "$$unformatted"; \
		exit 1; \
	fi

fmt-cpp:
	@if ! command -v "$(CLANG_FORMAT)" >/dev/null 2>&1; then \
		printf '%s\n' 'clang-format is required for fmt-cpp' >&2; \
		exit 127; \
	fi
	$(CLANG_FORMAT) -i $(CPP_FORMAT_FILES)

check-cpp-format:
	@if ! command -v "$(CLANG_FORMAT)" >/dev/null 2>&1; then \
		printf '%s\n' 'clang-format is required for check-cpp-format' >&2; \
		exit 127; \
	fi
	$(CLANG_FORMAT) --dry-run --Werror $(CPP_FORMAT_FILES)

vet:
	$(GO) -C $(GO_DIR) vet ./...
	$(GO) vet ./cmd/tlps/...

check-go-modules:
	@test "$$($(GO) list -m -f '{{.Path}}' all)" = "$$(printf '%s\n' github.com/davidson-nathan/tlps github.com/davidson-nathan/tlps/go)"
	@test "$$($(GO) -C $(GO_DIR) list -m -f '{{.Path}}' all)" = github.com/davidson-nathan/tlps/go

staticcheck:
	go-staticcheck ./...
	cd $(GO_DIR) && go-staticcheck ./...

check: check-go-format vet test

clean:
	rm -rf coverage/coverage.out coverage/coverage.html $(C_BUILD_DIR) build/c-shared $(CPP_BUILD_DIR) $(C_FUZZ_BUILD_DIR) $(CPP_FUZZ_BUILD_DIR) $(FUZZ_WORK_DIR) build/bindings/tests build/bindings/javascript build/npm dist/npm dist/vscode rust/fuzz/target rust/fuzz/corpus rust/fuzz/artifacts
	$(GO) -C $(GO_DIR) clean ./...
	@if test -f rust/Cargo.toml; then cargo clean --manifest-path rust/Cargo.toml; fi
	@if test -f rust/fuzz/Cargo.toml; then cargo clean --manifest-path rust/fuzz/Cargo.toml; fi

help:
	@printf '%s\n' \
		'tlps - Typed Language for Portable Schemas' \
		'' \
		'build          Build all available implementations' \
		'build-c-spec   Build the C specification tests' \
		'build-c-integration-corpus Build the C integration corpus tests' \
		'build-bindings Build the optional binding components (C ABI, JavaScript)' \
		'build-bindings-js Build and stage the host JavaScript prebuild' \
		'test-vscode Run VS Code unit tests (HOST=1 for extension-host tests)' \
		'package-vscode Package a VSIX (VS_CODE_TARGET=all for all targets)' \
		'typecheck-bindings Type-check the JavaScript package declarations' \
		'package-bindings Pack the @nathansan/tlps npm artifact' \
		'test           Test all available implementations' \
		'test-c-spec    Run the C specification tests' \
		'test-c-integration-corpus Run the C integration corpus tests' \
		'test-bindings  Test the optional binding components (C ABI, Python, JavaScript)' \
		'test-short     Run short Go tests' \
		'test-coverage  Run Go tests with coverage' \
		'fuzz-go        Fuzz the Go targets for FUZZ_SECONDS each' \
		'fuzz-cli       Fuzz the CLI targets for FUZZ_TLPS_SECONDS each' \
		'fuzz-c         Fuzz the C targets for FUZZ_SECONDS each' \
		'fuzz-cpp       Fuzz the C++ targets for FUZZ_SECONDS each' \
		'fuzz-rust      Fuzz the Rust targets for FUZZ_SECONDS each' \
		'fuzz           Run all language fuzz targets' \
		'fuzz-smoke      Run all fuzz targets for FUZZ_SMOKE_SECONDS each' \
		'fmt            Format the Go implementation' \
		'check-go-format Check Go formatting without modifying files' \
		'fmt-cpp        Format the C++ implementation, tests, fuzzers, and examples' \
		'check-cpp-format Check C++ formatting without modifying files' \
		'vet            Run Go vet' \
		'check-go-modules Check the root and library Go module graphs' \
		'check-go-release Check the Go module from an isolated consumer' \
		'staticcheck    Run Go static analysis' \
		'check          Check Go formatting, run vet, and run tests' \
		'npm-build   Build the JavaScript binding' \
		'npm-test    Test the JavaScript binding' \
		'npm-package Package the npm binding' \
		'test-python Test the Python binding' \
		'test-javascript Test the JavaScript binding' \
		'version-test Test version verification' \
		'version-e2e Test version propagation or release artifacts' \
		'clean          Remove build artifacts'

# Local suites used by the test report.
test-c-local: test-c test-bindings-abi

test-python-local: test-bindings-python

test-javascript-local: test-bindings-js test-bindings-js-native typecheck-bindings test-bindings-typed test-bindings-js-package-local

.PHONY: ci
.PHONY: check-release check-vscode-engine
check-vscode-engine:
	$(PYTHON) -B editors/vscode/scripts/verify-vsix.py --check-source

check-release: check-vscode-engine
	python3 -B scripts/test-marketplace.py
	python3 -B scripts/test-release-ci.py
	python3 -B scripts/test-release-artifacts.py
	$(PYTHON) -B scripts/test-vscode-engine.py
	python3 -B scripts/check-vsce-oidc.py

ci: check-release check-go-release
	pnpm --dir bindings/javascript run format:check
	$(MAKE) build
	$(MAKE) vet
	bash scripts/ci-check.sh
	$(MAKE) ci-release

.PHONY: ci-release ci-native ci-package
ci-release: build-bindings-js
	bash scripts/ci-release.sh all

ci-native:
	bash scripts/ci-release.sh native

ci-package: build-bindings-js
	bash scripts/ci-release.sh package

.PHONY: version-test
version-test: ## Test release version verification
	python3 -B scripts/test-release-artifacts.py

# Verify the artifacts produced by the existing release workflow.
.PHONY: version-e2e
version-e2e: version-test ## Verify version propagation through builds
	GOPROXY=off GOSUMDB=off GOWORK=off python3 -B scripts/test-version-build.py
	@if [ -n "$(RELEASE_TAG)$(ARTIFACT_DIR)" ]; then \
		test -n "$(RELEASE_TAG)" && test -n "$(ARTIFACT_DIR)" || { echo "Provide both RELEASE_TAG and ARTIFACT_DIR"; exit 2; }; \
		python3 -B scripts/check-release-artifacts.py tlps "$(RELEASE_TAG)" "$(ARTIFACT_DIR)"; \
	fi

# Common binding and npm entry points.
.PHONY: npm-build npm-test npm-package test-python test-javascript
npm-build: build-bindings-js ## Build the JavaScript binding

npm-test: test-bindings-js ## Run JavaScript binding tests

npm-package: package-bindings ## Pack the JavaScript binding

test-python: test-bindings-python ## Run Python binding tests

test-javascript: test-bindings-js ## Run JavaScript binding tests
