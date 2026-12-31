import test from "node:test";
import assert from "node:assert/strict";
import { parse, stringify, stringifyDefault } from "../src/index.mjs";

test("native values encode with an explicitly selected default", () => {
  const value = { default: [], "bad key": {}, nil: null };
  const source = stringifyDefault("_tlpsEmpty1", value);
  assert.match(source, /const _tlpsEmpty3: array<any>/);
  assert.match(source, /"default":/);
  assert.equal(source, stringifyDefault("_tlpsEmpty1", value));
  const document = parse(source);
  try {
    assert.equal(document.defaultName, "_tlpsEmpty1");
    assert.equal(document.defaultValue.get("nil").scalar, null);
    assert.equal(document.defaultValue.get("default").length, 0);
    assert.match(document.canonicalWithDefault("_tlpsEmpty1"), /default _tlpsEmpty1;\n$/);
  } finally {
    document.close();
  }
  assert.doesNotMatch(stringify({ x: 1 }), /default /);
});

test("encoding limits and cycles", () => {
  const cycle = [];
  cycle.push(cycle);
  assert.throws(() => stringify(cycle), /cyclic/);
  assert.throws(() => stringify("long", { maxOutputBytes: 2 }), /limit/);
  assert.match(stringifyDefault("config", [], { type: "array<string>" }), /array<string>/);
});
