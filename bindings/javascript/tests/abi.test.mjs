import test from "node:test";
import assert from "node:assert/strict";
import { native } from "../src/native.mjs";
test("native addon reports the stable ABI contract", () => {
  assert.deepEqual(native.abiGetInfo().abiVersion, { major: 1, minor: 0 });
});
