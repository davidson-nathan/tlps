# Root orchestration for the native TLPS implementations.

GO := go
GO_DIR := go
CMAKE := cmake
C_BUILD_DIR := c/build
CPP_BUILD_DIR := cpp/build
C_FUZZ_BUILD_DIR := c/build-fuzz
CPP_FUZZ_BUILD_DIR := cpp/build-fuzz
FUZZ_WORK_DIR := tmp/fuzz-work
FUZZ_SEED_DIR := tests/fixtures/fuzz
FUZZ_TARGETS := lexer parser marshal
FUZZ_SECONDS ?= 300
FUZZ_SANITIZERS ?= address,undefined
FUZZ_SANITIZE_FLAGS = $(if $(FUZZ_SANITIZERS),-fsanitize=$(FUZZ_SANITIZERS))
CLANG ?= clang
CLANGXX ?= clang++
CLANG_FORMAT ?= clang-format
CPP_FORMAT_DIRS := cpp/ast cpp/examples cpp/fuzz cpp/include cpp/internal cpp/lexer cpp/parser cpp/resolver cpp/tests
CPP_FORMAT_FILES := $(wildcard cpp/*.cpp cpp/*.hpp cpp/*.h) $(shell find $(CPP_FORMAT_DIRS) -type f \( -name '*.cpp' -o -name '*.hpp' -o -name '*.h' \) -print)

.DEFAULT_GOAL := test

.PHONY: all build build-all build-go build-c build-c-spec build-c-seed-regression build-cpp build-rust
all: test

build: build-all

build-all: build-go build-c build-cpp build-rust

build-go:
	$(GO) -C $(GO_DIR) build ./...

build-c:
	$(CMAKE) -S c -B $(C_BUILD_DIR) -DCMAKE_BUILD_TYPE=Release
	$(CMAKE) --build $(C_BUILD_DIR)

build-c-spec:
	$(CMAKE) -S c -B $(C_BUILD_DIR) -DCMAKE_BUILD_TYPE=Debug
	$(CMAKE) --build $(C_BUILD_DIR) --target tlps_spec_runner_selftest tlps_spec_all_test

build-c-seed-regression:
	$(CMAKE) -S c -B $(C_BUILD_DIR) -DCMAKE_BUILD_TYPE=Debug
	$(CMAKE) --build $(C_BUILD_DIR) --target tlps_seed_regression_test tlps_seed_regression_syntax_probe_test

build-cpp:
	$(CMAKE) -S cpp -B $(CPP_BUILD_DIR) -DCMAKE_BUILD_TYPE=Release
	$(CMAKE) --build $(CPP_BUILD_DIR)

build-rust:
	@if test -f rust/Cargo.toml; then cargo build --manifest-path rust/Cargo.toml; fi

.PHONY: test test-all test-go test-c test-c-spec test-c-seed-regression test-cpp test-rust test-short test-coverage
test: test-all

test-all: test-go test-c test-cpp test-rust

test-go:
	$(GO) -C $(GO_DIR) test -race -count=1 ./...

test-c:
	$(CMAKE) -S c -B $(C_BUILD_DIR) -DCMAKE_BUILD_TYPE=Debug
	$(CMAKE) --build $(C_BUILD_DIR)
	ctest --test-dir $(C_BUILD_DIR) --output-on-failure

test-c-spec: build-c-spec
	ctest --test-dir $(C_BUILD_DIR) -R '^tlps_spec_' --output-on-failure

test-c-seed-regression: build-c-seed-regression
	ctest --test-dir $(C_BUILD_DIR) -R '^tlps_seed_regression' --output-on-failure

test-cpp:
	$(CMAKE) -S cpp -B $(CPP_BUILD_DIR) -DCMAKE_BUILD_TYPE=Debug
	$(CMAKE) --build $(CPP_BUILD_DIR)
	ctest --test-dir $(CPP_BUILD_DIR) --output-on-failure

test-rust:
	@if test -f rust/Cargo.toml; then cargo test --manifest-path rust/Cargo.toml; fi

test-short:
	$(GO) -C $(GO_DIR) test -short ./...

test-coverage:
	$(GO) -C $(GO_DIR) test -race -coverprofile=../coverage.out -covermode=atomic ./...
	$(GO) -C $(GO_DIR) tool cover -html=../coverage.out -o ../coverage.html

.PHONY: fuzz fuzz-smoke fuzz-go fuzz-c fuzz-cpp fuzz-rust
fuzz: fuzz-go fuzz-c fuzz-cpp fuzz-rust

FUZZ_SMOKE_SECONDS ?= 10
fuzz-smoke:
	$(MAKE) fuzz FUZZ_SECONDS=$(FUZZ_SMOKE_SECONDS)

fuzz-go:
	@mkdir -p $(FUZZ_WORK_DIR)/go
	$(GO) -C $(GO_DIR) test ./fuzz -run '^$$' -fuzz '^FuzzLexer$$' -fuzztime $(FUZZ_SECONDS)s -test.fuzzcachedir=$(CURDIR)/$(FUZZ_WORK_DIR)/go
	$(GO) -C $(GO_DIR) test ./fuzz -run '^$$' -fuzz '^FuzzParser$$' -fuzztime $(FUZZ_SECONDS)s -test.fuzzcachedir=$(CURDIR)/$(FUZZ_WORK_DIR)/go
	$(GO) -C $(GO_DIR) test ./fuzz -run '^$$' -fuzz '^FuzzMarshal$$' -fuzztime $(FUZZ_SECONDS)s -test.fuzzcachedir=$(CURDIR)/$(FUZZ_WORK_DIR)/go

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
	@for target in $(FUZZ_TARGETS); do \
		mkdir -p "$(FUZZ_WORK_DIR)/rust/$$target" || exit 1; \
		CC="$(CLANG)" CXX="$(CLANGXX)" cargo run --release \
			--manifest-path rust/fuzz/Cargo.toml --bin "$$target" -- \
			-artifact_prefix="$(FUZZ_WORK_DIR)/rust/$$target/" \
			-max_total_time=$(FUZZ_SECONDS) \
			"$(FUZZ_WORK_DIR)/rust/$$target" "$(FUZZ_SEED_DIR)/$$target" || exit 1; \
	done

.PHONY: fmt fmt-cpp check-cpp-format vet staticcheck check clean help
fmt:
	$(GO) -C $(GO_DIR) fmt ./...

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

staticcheck:
	cd $(GO_DIR) && go-staticcheck ./...

check: fmt vet test

clean:
	rm -rf coverage.out coverage.html $(C_BUILD_DIR) $(CPP_BUILD_DIR) $(C_FUZZ_BUILD_DIR) $(CPP_FUZZ_BUILD_DIR) $(FUZZ_WORK_DIR) rust/fuzz/target rust/fuzz/corpus rust/fuzz/artifacts
	$(GO) -C $(GO_DIR) clean ./...
	@if test -f rust/Cargo.toml; then cargo clean --manifest-path rust/Cargo.toml; fi
	@if test -f rust/fuzz/Cargo.toml; then cargo clean --manifest-path rust/fuzz/Cargo.toml; fi

help:
	@printf '%s\n' \
		'tlps - Typed Language for Portable Schemas' \
		'' \
		'build          Build all available implementations' \
		'build-c-spec   Build the C specification tests' \
		'build-c-seed-regression Build the C seed regression tests' \
		'test           Test all available implementations' \
		'test-c-spec    Run the C specification tests' \
		'test-c-seed-regression Run the C seed regression tests' \
		'test-short     Run short Go tests' \
		'test-coverage  Run Go tests with coverage' \
		'fuzz-go        Fuzz the Go targets for FUZZ_SECONDS each' \
		'fuzz-c         Fuzz the C targets for FUZZ_SECONDS each' \
		'fuzz-cpp       Fuzz the C++ targets for FUZZ_SECONDS each' \
		'fuzz-rust      Fuzz the Rust targets for FUZZ_SECONDS each' \
		'fuzz           Run all language fuzz targets' \
		'fuzz-smoke      Run all fuzz targets for FUZZ_SMOKE_SECONDS each' \
		'fmt            Format the Go implementation' \
		'fmt-cpp        Format the C++ implementation, tests, fuzzers, and examples' \
		'check-cpp-format Check C++ formatting without modifying files' \
		'vet            Run Go vet' \
		'staticcheck    Run Go static analysis' \
		'check          Run formatting, vet, and tests' \
		'clean          Remove build artifacts'
