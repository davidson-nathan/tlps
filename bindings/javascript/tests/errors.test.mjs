import test from "node:test";
import assert from "node:assert/strict";
import { TlpsError, DiagnosticError, ClosedHandleError } from "../src/errors.mjs";
test("public errors preserve status and class identity", () => {
  assert.equal(new TlpsError("failure", 6).status, 6);
  assert.ok(new ClosedHandleError() instanceof TlpsError);
});

test("diagnostics are structured immutable records", () => {
  const error = new DiagnosticError("parse failed", 6, [
    {
      code: 1001,
      message: "invalid token",
      line: 2,
      column: 3,
      related: [{ line: 1, column: 1 }],
    },
  ]);
  assert.equal(error.diagnostics[0].codeName, "TLPS1001");
  assert.equal(Object.isFrozen(error.diagnostics[0].related[0]), true);
});

test("parse errors expose structured diagnostics", async () => {
  const { parse } = await import("../src/index.mjs");
  assert.throws(
    () => parse("const ="),
    (error) =>
      error.name === "DiagnosticError" &&
      error instanceof TlpsError &&
      Array.isArray(error.diagnostics) &&
      error.diagnostics.length > 0 &&
      Number.isInteger(error.diagnostics[0].code),
  );
});
