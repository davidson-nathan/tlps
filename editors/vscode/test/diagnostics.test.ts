import assert from "node:assert/strict";
import test from "node:test";
import { convertDiagnostics, isCurrentVersion } from "../src/diagnostics";
import { diagnosticMessage, returnSelector } from "../src/diagnostic-guidance";
import { loadEngine } from "./helpers";

test("native diagnostics produce useful editor messages for real source", async () => {
  const engine = await loadEngine();
  const source = 'const conf = { name: "usage-samples" };\nreturn conf;';
  let records: ReturnType<typeof convertDiagnostics> = [];
  try {
    engine.parse(source).close();
    assert.fail("return should be rejected");
  } catch (error) {
    const diagnostics = (error as { diagnostics?: Parameters<typeof convertDiagnostics>[1] }).diagnostics;
    assert.ok(diagnostics?.length);
    records = convertDiagnostics(source, diagnostics);
  }
  assert.equal(source.slice(records[0].range.start, records[0].range.end), "return");
  assert.match(records[0].message, /default name;/);
});

test("unknown types and fields include the selected identifier", () => {
  assert.match(diagnosticMessage("Nope", 0, "unknown type", 4), /unknown type "Nope"/);
  assert.match(diagnosticMessage("typo", 0, "unknown struct field", 4), /field "typo" is not defined/);
});

test("declaration errors explain return and distinguish other top-level tokens", () => {
  const source = 'const conf = { name: "usage-samples" };\nreturn conf;';
  const offset = source.indexOf("return");
  const [diagnostic] = convertDiagnostics(source, [{
    code: 2001, message: "expected declaration",
    offset, endOffset: offset + 6, severity: 1,
  }]);
  assert.match(diagnostic.message, /does not support 'return'/);
  assert.match(diagnostic.message, /default name;/);
  assert.equal(diagnostic.code, "TLPS2001");
  assert.deepEqual(returnSelector(source, offset), { start: offset, end: source.length, name: "conf" });
  assert.match(diagnosticMessage("let x = 1", 0, "expected declaration"), /'let' is not a TLPS declaration/);
  assert.match(diagnosticMessage("42", 0, "expected declaration"), /top-level TLPS declaration/);
});

test("return replacement requires an earlier constant and a final standalone statement", () => {
  for (const source of [
    "return missing;",
    "const x = 1; return x; const y = 2;",
    "const x = 1; default x; return x;",
    "const x = 1; return /* keep */ x;",
    "const x = 1; return x + 1;",
  ]) assert.equal(returnSelector(source, source.indexOf("return")), undefined, source);
  const source = "const x = 1;\nreturn x; // keep";
  assert.deepEqual(returnSelector(source, source.indexOf("return")), {
    start: source.indexOf("return"), end: source.indexOf("; //") + 1, name: "x",
  });
});

test("common diagnostics retain engine text and add relevant guidance", () => {
  for (const [message, hint] of [
    ["expected value", /literal/],
    ["missing :", /key: value/],
    ["reference must name an earlier const", /before using/],
    ["missing required struct field", /required field/],
    ["discriminator is required", /\$type/],
    ["unterminated string literal", /double quote/],
  ] as const) {
    const result = diagnosticMessage("", 0, message);
    assert.ok(result.startsWith(message));
    assert.match(result, hint);
  }
  assert.equal(diagnosticMessage("", 0, "unrecognized engine message"), "unrecognized engine message");
});

test("diagnostics map primary and related byte spans and preserve engine codes", () => {
  const text = 'const name = "é";';
  const offset = Buffer.byteLength('const name = "', "utf8");
  const converted = convertDiagnostics(text, [{
    code: 2004,
    severity: 1,
    message: "unknown field",
    offset,
    endOffset: offset + 2,
    related: [{ offset: 6, endOffset: 10, label: "declaration" }],
  }]);
  assert.equal(text.slice(converted[0].range.start, converted[0].range.end), "é");
  assert.equal(converted[0].code, "TLPS2004");
  assert.equal(converted[0].severity, 0);
  assert.equal(converted[0].related[0].message, "declaration");
  assert.equal(text.slice(converted[0].related[0].range.start, converted[0].related[0].range.end), "name");
});

test("truncation diagnostics add one informational record", () => {
  for (const code of [9001, 7005]) {
    const records = convertDiagnostics("x", [{
      code,
      message: "diagnostics truncated",
      offset: 0,
      endOffset: 1,
    }]);
    assert.equal(records.length, 1);
    assert.equal(records[0].code, `TLPS${code}`);
    assert.equal(records[0].severity, 2);
  }
});

test("diagnostics from an older document version are discarded", () => {
  assert.equal(isCurrentVersion(4, 5), false);
  assert.equal(isCurrentVersion(5, 5), true);
});
