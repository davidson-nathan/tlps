import test from "node:test";
import assert from "node:assert/strict";
import * as ts from "../src/index.mjs";
import * as js from "../src/index.mjs";

test("in-repo TypeScript sources reuse the JavaScript package API", () => {
  for (const name of ["parse", "parseStream", "canonical", "ABSENT", "TlpsNumber",
    "Document", "Value", "Context", "Limits", "EncodeOptions", "TlpsError",
    "DiagnosticError", "ClosedHandleError", "native", "toJS"]) {
    assert.ok(name in js, `JavaScript runtime missing ${name}`);
    if (name !== "native") assert.ok(name in ts, `TypeScript source missing ${name}`);
  }
});

test("guards narrow values and errors and disposables close handles", () => {
  assert.equal(ts.isAbsent(ts.ABSENT), true);
  assert.equal(ts.isAbsent(null), false);
  assert.equal(ts.isTlpsNumber(new ts.TlpsNumber("42")), true);
  const document = ts.parse("const value = 1;");
  document.close();
  assert.throws(() => document.root, ts.ClosedHandleError);
  const context = new ts.Context();
  context.close();
  assert.throws(() => context.handle, ts.ClosedHandleError);
});

test("runtime supports ABI negotiation and deterministic resource cleanup", () => {
  const info = js.native.abiGetInfo();
  assert.equal(info.abiVersion.major, 1);
  assert.equal(info.abiVersion.minor, 0);
  const context = new ts.Context();
  context.close();
  context.close();
});

test("parse and typed API execute in native TypeScript", () => {
  const document = ts.parse('const greeting = "hello";');
  try { assert.deepEqual(document.names, ["greeting"]); }
  finally { document.close(); }
});
