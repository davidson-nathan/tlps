import assert from "node:assert/strict";
import test from "node:test";
import { byteSpanToIndexRange } from "../src/positions";

test("byte spans map UTF-8 offsets to UTF-16 indices", () => {
  const text = 'const x = "é😀"; @';
  const tokenStart = Buffer.byteLength('const x = "é😀"; ', "utf8");
  const range = byteSpanToIndexRange(text, tokenStart, tokenStart + 1);
  assert.equal(text.slice(range.start, range.end), "@");
});

test("byte offsets clamp at code point boundaries and preserve lone surrogates", () => {
  const text = "a😀\ud800z";
  assert.deepEqual(byteSpanToIndexRange(text, 2, 6), { start: 1, end: 3 });
  assert.deepEqual(byteSpanToIndexRange(text, 5, 8), { start: 3, end: 4 });
});
