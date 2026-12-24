import assert from "node:assert/strict";
import test from "node:test";
import { convertDiagnostics, isCurrentVersion } from "../diagnostics";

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
