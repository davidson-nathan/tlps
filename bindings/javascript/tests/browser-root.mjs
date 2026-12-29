import assert from "node:assert/strict";
import * as api from "@nathansan/tlps";

assert.match(import.meta.resolve("@nathansan/tlps"), /wasm-dist\/index\.mjs$/);
await Promise.all([api.init(), api.init()]);
const doc = api.parse("const port = 8080;");
try {
  assert.equal(doc.value("port").scalar.toBigInt(), 8080n);
} finally {
  doc.close();
}
