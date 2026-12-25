<h1><img src="icons/tlps-language-heading.png" alt="" width="36" height="54" align="middle"> TLPS</h1>

**Typed Language for Portable Schemas** is a declarative data format for
configuration and structured data. TLPS documents use `const` declarations,
optional schemas, and UTF-8 strings in `.tlps` files.

## Getting started with Go

Install the module with:

```sh
go get github.com/davidson-nathan/tlps/go
```

The Go install command requires a release with a matching `go/vX.Y.Z` tag.
The latest published release predates those tags. Until the next release, use
the source checkout as a local Go module replacement.

Parse a document into a Go struct:

```go
package main

import (
	"fmt"

	"github.com/davidson-nathan/tlps/go"
)

func main() {
	var config struct {
		Host     string   `tlps:"host"`
		Port     int      `tlps:"port"`
		Debug    bool     `tlps:"debug"`
		Features []string `tlps:"features"`
	}

	data := `
        const host = "localhost";
        const port = 8080;
        const debug = true;
        const features = ["auth", "logging"];
    `

	err := tlps.Unmarshal([]byte(data), &config)
	if err != nil {
		panic(err)
	}

	fmt.Printf("Host: %s\n", config.Host)
	fmt.Printf("Port: %d\n", config.Port)
}
```

The program prints `Host: localhost` and `Port: 8080`.

For JavaScript or TypeScript, install the published package with
`npm install @nathansan/tlps` (Node.js 24 or newer). For VS Code, download the
VSIX matching your platform from [GitHub Releases](https://github.com/davidson-nathan/tlps/releases)
and use **Install from VSIX...**. See the [extension guide](editors/vscode/README.md).

## A TLPS document

```tlps
struct Server {
    host: string = "localhost";
    port: uint16 = 8080;
}

const server = Server{host = "example.com"};
default server;
```

A document can contain several constants. The optional final `default`
declaration selects one for convenience when decoding. All constants remain
available by name and through the document root.

## Tools and guides

| Guide | Contents |
|---|---|
| [Language specification](docs/tlps-language-specification.md) | Grammar, types, validation, diagnostics, and canonical encoding |
| [Go API](docs/go-api.md) | Parsing files, decoding, marshaling, and resource limits |
| [Command-line interface](docs/tlps-cli.md) | Querying and formatting documents |
| [C ABI](docs/c-abi.md) | Public headers, ownership, and compatibility |
| [C](c/README.md) and [C++](cpp/README.md) | Native libraries and examples |
| [Rust](rust/README.md) | Rust parsing, conversion, and ownership |
| [Python](bindings/python/README.md) and [JavaScript/TypeScript](bindings/javascript/README.md) | Language bindings |
| [Visual Studio Code](editors/vscode/README.md) | Editor features and settings |

The public language baseline is v0.3.0. The specification also identifies the
object-union discriminator behavior targeted for v0.4.0.

## Command line

From a repository checkout, build the CLI with `make build-cli`. The executable
is written to `tmp/bin/tlps` by default.

```sh
printf '%s\n' 'const server = { port: 8080 };' | tmp/bin/tlps '.server.port'
```

The command prints `8080`. See the [CLI guide](docs/tlps-cli.md) for options
and query syntax.

## Build from source

The repository includes independent Go, C, C++, and Rust implementations.
Run `make build` from the repository root to build them. The C library provides
the shared ABI used by the Python and JavaScript bindings.
