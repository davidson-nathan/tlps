import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as tlps from "../wasm-dist/index.mjs";

await tlps.init({
  wasmBinary: await readFile(new URL("../wasm-dist/binding.wasm", import.meta.url)),
});

test("Wasm encodes native collections and selects a default", () => {
  const source = tlps.stringifyDefault("config", { allow: [], dependencies: {} });
  const document = tlps.parse(source);
  try {
    assert.equal(document.defaultName, "config");
    assert.match(document.canonicalWithDefault("config"), /default config;\n$/);
  } finally {
    document.close();
  }
});

test("Wasm parses, exposes values and closes documents", () => {
  const document = tlps.parse('const host = "localhost"; const port = 8080;');
  const port = document.value("port");
  assert.equal(port.scalar.toBigInt(), 8080n);
  assert.equal(document.root.toJS().host, "localhost");
  assert.match(document.canonical(), /8080/);
  document.close();
  assert.throws(() => port.scalar, tlps.ClosedHandleError);
});

test("Wasm supports codecs, diagnostics, contexts and streams", async () => {
  assert.deepEqual(tlps.decodeTyped("const port = 8080;", tlps.t.struct({ port: tlps.t.uint16 })), {
    port: 8080n,
  });
  assert.throws(() => tlps.parse("const ="), tlps.DiagnosticError);
  const context = new tlps.Context();
  const document = await tlps.parseStream([new TextEncoder().encode('const x = "é";')], {
    context,
  });
  assert.equal(document.value("x").scalar, "é");
  document.close();
  context.close();
});

test("Wasm supports schema inspection and parse limits", () => {
  const document = tlps.parse('struct Person { name: string; } const p = Person { name = "Ada" };');
  try {
    assert.equal(document.schema.findType("Person").info.name, "Person");
    assert.equal(document.value("p").get("name").scalar, "Ada");
  } finally {
    document.close();
  }
  assert.throws(() => tlps.parse("const x = 1;", { limits: { max_input_bytes: 1 } }));
});
