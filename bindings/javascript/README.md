# TLPS for JavaScript and TypeScript

Parse and validate [TLPS](https://github.com/davidson-nathan/tlps) configuration and structured data in Node.js, Bun, Deno, or browsers. The package includes TypeScript types, typed codecs, and native and WebAssembly bindings.

## Installation

```sh
npm install @nathansan/tlps
```

The native backend requires Node.js 24 or newer, or a compatible Bun or Deno runtime. Native prebuilds target Linux (glibc, x64 and arm64), macOS (x64 and arm64), and Windows (x64).

## Quick start

```js
import { parse } from "@nathansan/tlps";

const document = parse('const host = "localhost"; const port = 8080;');
try {
  console.log(document.root.toJS());
} finally {
  document.close();
}
```

Use `document.value("port")` to access a declaration by name. For canonical TLPS output, call `document.canonical()`.

## Encoding

```js
import { stringify, stringifyDefault } from "@nathansan/tlps";

const source = stringifyDefault("config", { allow: [], dependencies: {} });
const ordinary = stringify({ enabled: true }, { name: "config" });
const typed = stringifyDefault("allow", [], { type: "array<string>" });
```

`stringify` encodes one named constant without a default selector unless
`default: true` is supplied. Empty collections use `any` when element types
are unknown. A `type` expression can specify the named value's TLPS type.
Nested empty collections may introduce helper constants. Use
`document.canonicalWithDefault("config")` to select an existing constant
while encoding a parsed document.

## TypeScript validation

Use codecs to decode values into a typed object:

```ts
import { decodeTyped, t } from "@nathansan/tlps";

const config = decodeTyped(
  'const host = "localhost"; const port = 8080;',
  t.struct({ host: t.string, port: t.uint16 }),
);

console.log(config.host, config.port); // localhost 8080n
```

Integer codecs return `bigint` to preserve precision. Codecs also support arrays, maps, tuples, optional values, enums, and unions.

## Errors and resource management

Invalid TLPS source throws a `DiagnosticError` with structured diagnostics:

```js
import { DiagnosticError, parse } from "@nathansan/tlps";

try {
  const document = parse("const =");
  document.close();
} catch (error) {
  if (!(error instanceof DiagnosticError)) throw error;
  for (const diagnostic of error.diagnostics) {
    console.error(diagnostic.line, diagnostic.column, diagnostic.message);
  }
}
```

Close documents when finished, or use `using` for automatic cleanup. Accessing a closed document throws `ClosedHandleError`.

For precise numeric conversion, use `value.scalar` when it is a `TlpsNumber`, then call `toBigInt()`, `toSafeNumber()`, `toFloat32()`, or `toFloat64()`. To parse an iterable of string or UTF-8 byte chunks, use `await parseStream(chunks)` and close the returned document.

## Links

- [Source and language documentation](https://github.com/davidson-nathan/tlps)
- [Report an issue](https://github.com/davidson-nathan/tlps/issues)
- [License: Apache 2.0](https://github.com/davidson-nathan/tlps/blob/main/LICENSE)

## Browsers and WebAssembly

Use the package root with an ES module bundler such as Vite. Browser builds
select WebAssembly automatically. Initialize it once before calling the
synchronous API.

```ts
import { init, decodeTyped, t } from "@nathansan/tlps";

await init();
const config = decodeTyped(
  'const host = "localhost"; const port = 8080;',
  t.struct({ host: t.string, port: t.uint16 }),
);
console.log(config.port); // 8080n
```

The entry point also works in Web Workers. The default bundle embeds the Wasm
bytes, so browser bundlers can relocate it freely. To load the separate `binding.wasm` asset, pass
`init({ locateFile: (path) => yourWasmUrl })` or
`init({ wasmBinary: bytes })`. Each worker initializes its own instance.
Close documents and contexts as with the Node API.

### Build the browser bundle from source

Install Emscripten 4.0.23, CMake and a C/C++ build tool, activate the
Emscripten environment, then run in this directory:

```sh
pnpm install --frozen-lockfile
pnpm run build:wasm
pnpm run test:wasm
```

The build produces `wasm-dist/index.mjs` and `wasm-dist/binding.wasm`.
For a direct browser import, serve `index.mjs` and import it as an ES module.
Node.js selects the native addon automatically. Its `init()` resolves immediately.
Use `@nathansan/tlps/wasm` to explicitly select Wasm in any environment.

## Bun and Deno

The package root selects the native addon in Bun and Deno. Both were smoke
tested on Linux x64 with Bun 1.5.0 and Deno 2.9.10. Native availability depends
on the platform and runtime's Node-API compatibility. The browser entry
point uses Wasm automatically when a bundler selects the `browser` condition.

For Deno with packages installed in `node_modules`, the native loader needs
read, FFI, and system permissions. For example

```sh
deno run --node-modules-dir=manual --allow-read --allow-ffi --allow-sys main.ts
```

To use Wasm without native-addon permissions, import `@nathansan/tlps/wasm`
and call `await init()`. Browser and Wasm users must initialize before parsing.
