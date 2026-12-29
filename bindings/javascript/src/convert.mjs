import { TlpsNumber } from "./numbers.mjs";
import { native } from "./native.mjs";
export function toJS(value, options = {}) {
  if (value instanceof TlpsNumber) {
    if (options.numbers === "bigint") return value.toBigInt();
    if (options.numbers === "string") return value.canonical();
    return value.toSafeNumber();
  }
  if (value && typeof value.toJS === "function") return value.toJS(options);
  if (Array.isArray(value)) return value.map((item) => toJS(item, options));
  if (value && typeof value === "object") {
    const result = Object.create(null);
    for (const [key, item] of Object.entries(value)) result[key] = toJS(item, options);
    return result;
  }
  return value;
}

export function materialize(value) {
  if (
    value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getOwnPropertySymbols(value).length === 1 &&
    Object.hasOwn(value, native.numberMarker) &&
    typeof value[native.numberMarker] === "string"
  ) {
    return new TlpsNumber(value[native.numberMarker]);
  }
  if (Array.isArray(value)) return Object.freeze(value.map(materialize));
  if (value && typeof value === "object") {
    const result = Object.create(null);
    for (const [key, item] of Object.entries(value)) result[key] = materialize(item);
    return Object.freeze(result);
  }
  return value;
}
