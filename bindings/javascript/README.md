# TLPS for JavaScript and TypeScript

Parse and validate [TLPS](https://github.com/davidson-nathan/tlps) configuration and structured data in Node.js. The package includes TypeScript types, typed codecs, and prebuilt native bindings.

## Installation

```sh
npm install @nathansan/tlps
```

Requires Node.js 24 or newer. Supported platforms are Linux (glibc, x64 and arm64), macOS (x64 and arm64), and Windows (x64). Alpine Linux and other musl systems are unsupported.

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
