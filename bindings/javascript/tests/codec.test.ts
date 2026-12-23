import test from "node:test";
import assert from "node:assert/strict";
import { t, decodeTyped, ABSENT } from "../src/index.mjs";
import type { Codec } from "../src/index.mjs";

test("numeric codecs enforce integer bounds and exact number conversion", () => {
  assert.equal(t.int8.decode("127"), 127n);
  assert.throws(() => t.int8.decode("128"), RangeError);
  assert.throws(() => t.uint64.decode("-1"), RangeError);
  assert.throws(() => t.int32.decode("1.5"), RangeError);
  assert.equal(t.float32.decode("1.5"), 1.5);
});

test("composable codecs preserve absent and null values", () => {
  const optional = t.optional(t.string);
  assert.equal(optional.decode(ABSENT), ABSENT);
  assert.equal(optional.decode(null), null);
  const codec = t.struct({ name: t.string, count: t.int16 });
  assert.deepEqual(codec.decode({ name: "sample", count: "12" }), { name: "sample", count: 12n });
  assert.throws(() => codec.decode({ name: "sample", count: "12", extra: true }), /unknown field/);
  const open = t.struct({ name: t.string }, { strict: false });
  assert.equal(open.decode({ name: "sample", extra: true }).name, "sample");
});

test("tuple, enum, union, and document decoding compose", () => {
  assert.deepEqual(t.tuple(t.string, t.bool).decode(["x", true]), ["x", true]);
  assert.equal(t.enumOf("red", "blue").decode("blue"), "blue");
  assert.equal(t.union(t.string, t.bool).decode(true), true);
  assert.deepEqual(decodeTyped('const value = "typed";', t.struct({ value: t.string })), { value: "typed" });
});

test("guarded direct self-recursion decodes and encodes finite values", () => {
  const shape: Record<string, Codec<unknown>> = {};
  const node = t.struct(shape);
  shape.value = t.string;
  shape.next = t.optional(node);

  const input = { value: "root", next: { value: "leaf", next: null } };
  assert.deepEqual(node.decode(input), input);
  assert.deepEqual(node.encode(input), input);
});
