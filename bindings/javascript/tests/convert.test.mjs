import test from "node:test";
import assert from "node:assert/strict";
import { toJS } from "../src/convert.mjs";
import { TlpsNumber } from "../src/numbers.mjs";
test("conversion recursively converts safe integer numbers", () => {
  const result = toJS({ a: [new TlpsNumber("42")] });
  assert.equal(Object.getPrototypeOf(result), null);
  assert.deepEqual(result.a, [42]);
});

test("conversion supports exact bigint and canonical string number modes", () => {
  const value = new TlpsNumber("9223372036854775807");
  assert.equal(toJS(value, { numbers: "bigint" }), 9223372036854775807n);
  assert.equal(toJS(value, { numbers: "string" }), "9223372036854775807");
});
