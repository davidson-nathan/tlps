<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="icons/tlps-logo-horizontal-dark.svg">
    <img src="icons/tlps-logo-horizontal-light.svg" alt="TLPS" width="126" height="40">
  </picture>
</h1>

**Typed Language for Portable Schemas (TLPS)** is a declarative format for
configuration and structured data, with named constants, reusable schemas for
validation, and an optional default value for decoding.

## Getting started with Go

In your Go module, install the TLPS package.

```sh
go get github.com/davidson-nathan/tlps/go
```

To update an existing dependency, run
`go get github.com/davidson-nathan/tlps/go@latest`.

Decode a TLPS document into a Go struct with `tlps.Unmarshal`.

```go
package main

import (
	"fmt"
	"log"

	"github.com/davidson-nathan/tlps/go"
)

func main() {
	var config struct {
		Host  string `tlps:"host"`
		Port  int    `tlps:"port"`
		Debug bool   `tlps:"debug"`
	}

	data := `
		const host = "localhost";
		const port = 8080;
		const debug = true;
	`

	if err := tlps.Unmarshal([]byte(data), &config); err != nil {
		log.Fatal(err)
	}

	fmt.Printf("%s:%d (debug=%t)\n", config.Host, config.Port, config.Debug)
}
```

Output

```text
localhost:8080 (debug=true)
```

See the [Go API guide](docs/go-api.md) for file parsing, marshaling, decoding,
and resource limits.

## Install with npm

Install the JavaScript and TypeScript package with npm. The package supports
Node.js, Bun, Deno, and browser builds using WebAssembly.

```sh
npm install @nathansan/tlps
```

See the [JavaScript and TypeScript guide](bindings/javascript/README.md) for
parsing, typed validation, and supported platforms.

## VS Code

Install [TLPS from the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=nathansan.tlps)
or run the following command.

```sh
code --install-extension nathansan.tlps
```

Open a `.tlps` file for syntax highlighting, completions, diagnostics, and
schema navigation. Run **TLPS: Validate Document** to check the file or
**TLPS: Format Document** to format it while preserving comments.

Queries and JSON previews or exports require the `tlps` CLI. See the
[extension guide](editors/vscode/README.md) for CLI setup and the Query Playground.

## Other languages and tools

| Resource           | Guide                                                                            |
| ------------------ | -------------------------------------------------------------------------------- |
| Python             | [Python binding](bindings/python/README.md)                                      |
| C and C++          | [C library](c/README.md) · [C++ library](cpp/README.md) · [C ABI](docs/c-abi.md) |
| Rust               | [Rust library](rust/README.md)                                                   |
| Command line       | [CLI guide](docs/tlps-cli.md)                                                    |
| Language reference | [TLPS language specification](docs/tlps-language-specification.md)               |

## A TLPS document

Schemas can supply defaults and constrain field types.

```tlps
struct Server {
    host: string = "localhost";
    port: uint16 = 8080;
}

const server = Server{host = "example.com"};
default server;
```

The optional final `default` declaration selects a constant for convenient
decoding. Other constants remain accessible by name.

## Build from source

From a repository checkout, run `make build` to build the language
implementations. To build just the command-line tool, run `make build-cli`.
The executable is written to `bin/tlps` by default.

The public language baseline is v0.3.0. The specification also identifies the
object-union discriminator behavior targeted for v0.4.0.
