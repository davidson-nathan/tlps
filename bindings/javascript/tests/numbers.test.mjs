import test from "node:test";
import assert from "node:assert/strict";
import { TlpsNumber } from "../src/numbers.mjs";
test("integer lexemes preserve exact 64-bit values", () => {
  const number = new TlpsNumber("9223372036854775807");
  assert.equal(number.toBigInt(), 9223372036854775807n);
  assert.throws(() => number.toSafeNumber(), RangeError);
  assert.equal(number.canonical(), "9223372036854775807");
  assert.equal(number.toBigInt(), 9223372036854775807n);
});

test("integer conversions enforce signed and unsigned 64-bit bounds", () => {
  const maximum = new TlpsNumber("9223372036854775807");
  const unsigned = new TlpsNumber("18446744073709551615");
  assert.equal(maximum.toInt64(), 9223372036854775807n);
  assert.equal(unsigned.toUint64(), 18446744073709551615n);
  assert.throws(() => unsigned.toInt64(), RangeError);
  assert.throws(() => new TlpsNumber("-1").toUint64(), RangeError);
});

test("checked floating conversions and canonical formatting preserve decimal meaning", () => {
  assert.equal(new TlpsNumber("1.2300e2").canonical(), "123");
  assert.equal(new TlpsNumber("0.00012").canonical(), "0.00012");
  assert.equal(new TlpsNumber("-0.0").canonical(), "0");
  assert.equal(new TlpsNumber("1.5").toFloat64(), 1.5);
  assert.equal(new TlpsNumber("1.1").toFloat32(), Math.fround(1.1));
  assert.throws(() => new TlpsNumber("1e400").toFloat64(), RangeError);
});

test("digit separators preserve TLPS number lexemes and convert exactly", () => {
  const number = new TlpsNumber("-1_000.50e-1");
  assert.equal(number.lexeme, "-1_000.50e-1");
  assert.equal(number.canonical(), "-100.05");
  assert.equal(new TlpsNumber("1_000").toBigInt(), 1000n);
  assert.equal(new TlpsNumber("1_000").toSafeNumber(), 1000);
  assert.equal(new TlpsNumber("1_000.5").toFloat64(), 1000.5);
  for (const lexeme of ["_1", "1_", "1__0", "1_.0", "1._0", "1e_2", "1e2_"]) {
    assert.throws(() => new TlpsNumber(lexeme), TypeError);
  }
});
