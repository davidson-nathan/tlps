import { parse } from "./index.mjs";
import { TlpsNumber } from "./numbers.mjs";

const reserved = new Set(
  "const struct type enum default true false null any number string bool int8 int16 int32 int64 uint8 uint16 uint32 uint64 float32 float64 array map tuple optional".split(
    " ",
  ),
);
const identifier = (s) => typeof s === "string" && /^[A-Za-z_][A-Za-z_0-9]*$/.test(s);
const nameValid = (s) => identifier(s) && !reserved.has(s);
const key = (s) => (identifier(s) && !reserved.has(s) ? s : JSON.stringify(s));

// Encode a native value as one named constant. Empty collections receive
// contextual types in helper declarations. JavaScript has no element types,
// so callers can supply a TLPS type for the named value when needed.
export function stringify(value, options = {}) {
  const {
    name = "value",
    type,
    default: selectDefault = false,
    maxDepth = 128,
    maxOutputBytes = 10 * 1024 * 1024,
  } = options;
  if (!nameValid(name)) throw new TypeError("invalid constant name");
  if (type !== undefined && (typeof type !== "string" || !/^[A-Za-z_0-9<>, |]+$/.test(type)))
    throw new TypeError("invalid TLPS type expression");
  if (
    !Number.isSafeInteger(maxDepth) ||
    maxDepth < 1 ||
    !Number.isSafeInteger(maxOutputBytes) ||
    maxOutputBytes < 1
  )
    throw new RangeError("invalid encoding limits");
  const helpers = [];
  const active = new Set();
  let counter = 0;
  let nodes = 0;
  const quote = (s) => {
    if (/[\uD800-\uDFFF]/u.test(s)) throw new TypeError("invalid Unicode string");
    return JSON.stringify(s);
  };
  function encode(v, depth, root = false) {
    if (depth > maxDepth || ++nodes > 1000000) throw new RangeError("encoding limit exceeded");
    if (v === null) return "null";
    if (typeof v === "string") return quote(v);
    if (typeof v === "boolean" || typeof v === "bigint") return String(v);
    if (typeof v === "number") {
      if (!Number.isFinite(v) || (Number.isInteger(v) && !Number.isSafeInteger(v)))
        throw new RangeError("number must be finite and integers must be safe");
      return String(v);
    }
    if (v instanceof TlpsNumber) return v.lexeme;
    if (
      typeof v !== "object" ||
      (!Array.isArray(v) &&
        Object.getPrototypeOf(v) !== Object.prototype &&
        Object.getPrototypeOf(v) !== null)
    )
      throw new TypeError("unsupported value");
    if (active.has(v)) throw new TypeError("cannot encode cyclic value");
    active.add(v);
    try {
      const array = Array.isArray(v);
      const keys = array ? null : Object.keys(v).sort();
      const length = array ? v.length : keys.length;
      if (length > 100000) throw new RangeError("collection limit exceeded");
      if (length === 0) {
        const literal = array ? "[]" : "{}";
        if (root && type !== undefined) return literal;
        let helper;
        do {
          helper = "_tlpsEmpty" + ++counter;
        } while (helper === name);
        if (helpers.length >= 9998) throw new RangeError("declaration limit exceeded");
        helpers.push(
          "const " + helper + ": " + (array ? "array<any>" : "map<any>") + " = " + literal + ";\n",
        );
        return helper;
      }
      if (array) {
        const items = [];
        for (let i = 0; i < length; i++) items.push(encode(v[i], depth + 1));
        return "[" + items.join(", ") + "]";
      }
      return (
        "{" +
        keys
          .map((k) => {
            quote(k);
            return key(k) + ": " + encode(v[k], depth + 1);
          })
          .join(", ") +
        "}"
      );
    } finally {
      active.delete(v);
    }
  }
  const body = encode(value, 0, true);
  const source =
    helpers.join("") +
    "const " +
    name +
    (type === undefined ? "" : ": " + type) +
    " = " +
    body +
    ";\n" +
    (selectDefault ? "default " + name + ";\n" : "");
  if (new TextEncoder().encode(source).length > maxOutputBytes)
    throw new RangeError("output byte limit exceeded");
  const document = parse(source);
  document.close();
  return source;
}

export function stringifyDefault(name, value, options = {}) {
  return stringify(value, { ...options, name, default: true });
}
