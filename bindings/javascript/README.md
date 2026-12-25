# JavaScript and TypeScript package

`@nathansan/tlps` 0.1.0 is the single package for JavaScript and TypeScript.
Import `@nathansan/tlps` from JavaScript or TypeScript. The package includes
ESM runtime code, TypeScript declarations, and typed codecs.

It requires Node.js 24 or newer with Node-API support. Prebuilt native addons
are packaged for `linux-x64-gnu`, `linux-arm64-gnu`, `darwin-arm64`, `darwin-x64`, and
`win32-x64`; musl Linux is unsupported.
The language contract is TLPS `v0.4.0-target`; the public baseline is TLPS
`v0.3.0`.

[Source repository](https://github.com/davidson-nathan/tlps) ·
[Report an issue](https://github.com/davidson-nathan/tlps/issues) ·
[Releases](https://github.com/davidson-nathan/tlps/releases)

## Installation

```sh
npm install @nathansan/tlps
```

See [the TypeScript example](examples/basic.ts) for a complete package consumer.

## Parsing and canonical output

```js
import { canonical, parse } from "@nathansan/tlps";

using document = parse("const service = {port: 8080}");
console.log(canonical(document));
console.log(document.root.toJS());
```

`parse` accepts TLPS source text and may receive a `limits` object. Limit values
are non-negative safe JavaScript integers or `BigInt` values. A failed parse
throws a `DiagnosticError` with structured diagnostic records.

`parseStream` accepts a synchronous or asynchronous iterable of strings or
`Uint8Array` chunks. It validates byte chunks as UTF-8 and returns a document
after the iterable ends.

`canonical` encodes a parsed document through the C ABI. Its options are
`includeSchema`, `includeDefault`, and `maxOutputBytes`.

## Lifetime

Documents own their native parsing context. Call `close()` for deterministic
release, or use JavaScript's explicit resource management with `using`.
Operations on a closed document throw `ClosedHandleError`.

Root values are immutable snapshots of document data. TLPS number lexemes are
represented by `TlpsNumber`; conversion to a JavaScript number is explicit
through `toSafeNumber()`, `toFloat32()`, or `toFloat64()`.

## Typed codecs

The package entry point also exports codecs and guards:

```ts
import { decodeTyped, t } from "@nathansan/tlps";

const settings = t.struct({ port: t.uint16 });
const value = decodeTyped("const port = 8080;", settings);
console.log(value.port);
```

The `t` namespace includes scalar, numeric, array, map, tuple, optional, enum,
struct, and union codecs.
