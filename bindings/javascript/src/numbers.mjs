export class TlpsNumber {
  constructor(lexeme) {
    if (
      typeof lexeme !== "string" ||
      !/^-?\d(?:_?\d)*(?:\.\d(?:_?\d)*)?(?:[eE][+-]?\d(?:_?\d)*)?$/.test(lexeme)
    ) {
      throw new TypeError("invalid TLPS number lexeme");
    }
    this.lexeme = lexeme;
    Object.freeze(this);
  }
  toBigInt() {
    if (/[.eE]/.test(this.lexeme)) throw new RangeError("number is not an integer");
    return BigInt(this.lexeme.replaceAll("_", ""));
  }
  toInt64() {
    const value = this.toBigInt();
    if (value < -(1n << 63n) || value > (1n << 63n) - 1n) {
      throw new RangeError("integer is outside int64 range");
    }
    return value;
  }
  toUint64() {
    const value = this.toBigInt();
    if (value < 0n || value > (1n << 64n) - 1n) {
      throw new RangeError("integer is outside uint64 range");
    }
    return value;
  }
  toSafeNumber() {
    const value = Number(this.lexeme.replaceAll("_", ""));
    if (!Number.isSafeInteger(value) || BigInt(value) !== this.toBigInt())
      throw new RangeError("integer is outside the safe range");
    return value;
  }
  toFloat32() {
    const value = Math.fround(Number(this.lexeme.replaceAll("_", "")));
    if (!Number.isFinite(value)) throw new RangeError("number is outside float32 range");
    return value;
  }
  toFloat64() {
    const value = Number(this.lexeme.replaceAll("_", ""));
    if (!Number.isFinite(value)) throw new RangeError("number is outside float64 range");
    return value;
  }
  canonical() {
    const [mantissa, exponentText] = this.lexeme.replaceAll("_", "").toLowerCase().split("e");
    const negative = mantissa.startsWith("-");
    const unsigned = negative ? mantissa.slice(1) : mantissa;
    const [whole, fraction = ""] = unsigned.split(".");
    const digits = whole + fraction;
    const exponent = exponentText === undefined ? 0 : Number(exponentText);
    const scale = fraction.length - exponent;
    let result;
    if (scale <= 0) result = digits + "0".repeat(-scale);
    else if (scale >= digits.length) result = `0.${"0".repeat(scale - digits.length)}${digits}`;
    else
      result = `${digits.slice(0, digits.length - scale)}.${digits.slice(digits.length - scale)}`;
    const [integerPart, decimalPart] = result.split(".");
    const integer = integerPart.replace(/^0+(?=\d)/, "");
    const decimal = decimalPart?.replace(/0+$/, "");
    const canonical = decimal ? `${integer}.${decimal}` : integer;
    return negative && /[1-9]/.test(canonical) ? `-${canonical}` : canonical;
  }
}
