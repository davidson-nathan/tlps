import { ABSENT, TlpsNumber, parse } from "./index.mjs";

function scalar(check, name) {
  return {
    decode(value) {
      const actual =
        value && typeof value === "object" && "toJS" in value
          ? value.toJS({ numbers: "string" })
          : value;
      if (!check(actual)) throw new TypeError(`expected ${name}`);
      return actual;
    },
    encode(value) {
      if (!check(value)) throw new TypeError(`expected ${name}`);
      return value;
    },
  };
}

function raw(value) {
  return value && typeof value === "object" && "toJS" in value
    ? value.toJS({ numbers: "string" })
    : value;
}

function integer(min, max) {
  return {
    decode(value) {
      const actual = raw(value);
      let result;
      try {
        result = actual instanceof TlpsNumber ? actual.toBigInt() : BigInt(actual);
      } catch {
        throw new RangeError("expected integer");
      }
      if (result < min || result > max) throw new RangeError("integer outside target range");
      return result;
    },
    encode(value) {
      if (typeof value !== "bigint" || value < min || value > max)
        throw new RangeError("integer outside target range");
      return value;
    },
  };
}

function float(single) {
  return {
    decode(value) {
      const actual = raw(value);
      const result =
        actual instanceof TlpsNumber
          ? single
            ? actual.toFloat32()
            : actual.toFloat64()
          : Number(actual);
      if (!Number.isFinite(result) || (single && !Number.isFinite(Math.fround(result))))
        throw new RangeError("number outside floating-point range");
      return single ? Math.fround(result) : result;
    },
    encode(value) {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        (single && !Number.isFinite(Math.fround(value)))
      )
        throw new RangeError("number outside floating-point range");
      return value;
    },
  };
}

export const t = {
  string: scalar((value) => typeof value === "string", "string"),
  bool: scalar((value) => typeof value === "boolean", "boolean"),
  null: scalar((value) => value === null, "null"),
  number: scalar(
    (value) =>
      typeof value === "number" ||
      typeof value === "string" ||
      typeof value === "bigint" ||
      value instanceof TlpsNumber,
    "number",
  ),
  int8: integer(-128n, 127n),
  uint8: integer(0n, 255n),
  int16: integer(-(1n << 15n), (1n << 15n) - 1n),
  uint16: integer(0n, (1n << 16n) - 1n),
  int32: integer(-(1n << 31n), (1n << 31n) - 1n),
  uint32: integer(0n, (1n << 32n) - 1n),
  int64: integer(-(1n << 63n), (1n << 63n) - 1n),
  uint64: integer(0n, (1n << 64n) - 1n),
  float32: float(true),
  float64: float(false),
  array(item) {
    return {
      decode(value) {
        const actual = raw(value);
        if (!Array.isArray(actual)) throw new TypeError("expected array");
        return actual.map((element) => item.decode(element));
      },
      encode(value) {
        if (!Array.isArray(value)) throw new TypeError("expected array");
        return value.map((element) => item.encode(element));
      },
    };
  },
  map(item) {
    return {
      decode(value) {
        const actual = raw(value);
        if (!actual || typeof actual !== "object" || Array.isArray(actual))
          throw new TypeError("expected map");
        return Object.fromEntries(
          Object.entries(actual).map(([key, element]) => [key, item.decode(element)]),
        );
      },
      encode(value) {
        if (!value || typeof value !== "object" || Array.isArray(value))
          throw new TypeError("expected map");
        return Object.fromEntries(
          Object.entries(value).map(([key, element]) => [key, item.encode(element)]),
        );
      },
    };
  },
  tuple(...items) {
    return {
      decode(value) {
        const actual = raw(value);
        if (!Array.isArray(actual) || actual.length !== items.length)
          throw new TypeError("expected tuple");
        return items.map((codec, index) => codec.decode(actual[index]));
      },
      encode(value) {
        if (!Array.isArray(value) || value.length !== items.length)
          throw new TypeError("expected tuple");
        return items.map((codec, index) => codec.encode(value[index]));
      },
    };
  },
  optional(item) {
    return {
      decode(value) {
        return value === ABSENT || value === null ? value : item.decode(value);
      },
      encode(value) {
        return value === ABSENT || value === null ? value : item.encode(value);
      },
    };
  },
  enumOf(...values) {
    return scalar((value) => values.includes(value), "enum member");
  },
  struct(shape, options = {}) {
    return {
      decode(value) {
        const actual = raw(value);
        if (!actual || typeof actual !== "object" || Array.isArray(actual))
          throw new TypeError("expected struct");
        if (options.strict !== false) {
          for (const key of Object.keys(actual))
            if (!(key in shape)) throw new TypeError(`unknown field ${key}`);
        }
        return Object.fromEntries(
          Object.entries(shape).map(([key, codec]) => [
            key,
            codec.decode(key in actual ? actual[key] : ABSENT),
          ]),
        );
      },
      encode(value) {
        if (!value || typeof value !== "object" || Array.isArray(value))
          throw new TypeError("expected struct");
        return Object.fromEntries(
          Object.entries(shape).map(([key, codec]) => [key, codec.encode(value[key])]),
        );
      },
    };
  },
  union(...branches) {
    return {
      decode(value) {
        let last;
        for (const codec of branches) {
          try {
            return codec.decode(value);
          } catch (error) {
            last = error;
          }
        }
        throw last ?? new TypeError("union has no branches");
      },
      encode(value) {
        let last;
        for (const codec of branches) {
          try {
            return codec.encode(value);
          } catch (error) {
            last = error;
          }
        }
        throw last ?? new TypeError("union has no branches");
      },
    };
  },
};

export function decodeTyped(source, codec) {
  const document = typeof source === "string" ? parse(source) : undefined;
  try {
    return codec.decode(document ? document.root : source);
  } finally {
    document?.close();
  }
}
