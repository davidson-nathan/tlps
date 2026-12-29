export const ABSENT = Symbol("TLPS absent field");
import { native } from "./native.mjs";
import { TlpsNumber } from "./numbers.mjs";
import { ClosedHandleError } from "./errors.mjs";
import { Type } from "./schema.mjs";
export class Value {
  constructor(raw, owner = null) {
    this._handle = raw;
    this._owner = owner;
    Object.freeze(this);
  }
  _check() {
    if (this._owner?.closed || !this._handle) throw new ClosedHandleError();
    return this._handle;
  }
  get info() {
    const info = native.valueInfo(this._check());
    if (info.declaredType) info.declaredType = new Type(info.declaredType, this._owner);
    if (info.resolvedType) info.resolvedType = new Type(info.resolvedType, this._owner);
    if (info.dynamicType) info.dynamicType = new Type(info.dynamicType, this._owner);
    return info;
  }
  get length() {
    return Number(native.valueLength(this._check()));
  }
  get scalar() {
    const value = native.valueScalar(this._check());
    return this.info.category === 4 ? new TlpsNumber(value) : value;
  }
  get(key) {
    if (typeof key === "number") return this.at(key);
    if (typeof key !== "string")
      throw new TypeError("Value.get expects a field name or array index");
    return native.fieldPresent(this._check(), key)
      ? new Value(native.valueField(this._handle, key), this._owner)
      : ABSENT;
  }
  at(index) {
    return new Value(native.valueAt(this._check(), index), this._owner);
  }
  unionPathAt(index) {
    return native.unionPathAt(this._check(), index);
  }
  get keys() {
    return Array.from({ length: this.length }, (_, i) => native.valueKeyAt(this._check(), i));
  }
  get absentFields() {
    return native.absentFields(this._check());
  }
  get children() {
    return native.valueChildren(this._check()).map((value) => new Value(value, this._owner));
  }
  toJS(options = {}) {
    const info = this.info;
    if (info.category <= 4) {
      const value = this.scalar;
      if (value instanceof TlpsNumber) {
        if (options.numbers === "bigint") return value.toBigInt();
        if (options.numbers === "string") return value.canonical();
        return value.toSafeNumber();
      }
      return value;
    }
    if (info.category === 5) return this.children.map((child) => child.toJS(options));
    if (info.category === 6) {
      const result = Object.create(null);
      for (const key of this.keys) {
        const child = this.get(key);
        if (child !== ABSENT) result[key] = child.toJS(options);
      }
      for (const key of this.absentFields) result[key] = ABSENT;
      return result;
    }
    return undefined;
  }
}
