import { native } from "./native.mjs";
import { ClosedHandleError } from "./errors.mjs";
import { Value } from "./value.mjs";

class BorrowedHandle {
  constructor(handle, owner = null) {
    this._handle = handle;
    this._owner = owner;
    Object.freeze(this);
  }
  _check() {
    if (this._owner?.closed) throw new ClosedHandleError();
    if (!this._handle) throw new ClosedHandleError();
    return this._handle;
  }
}
export class Schema extends BorrowedHandle {
  get typeCount() {
    return Number(native.schemaTypeCount(this._check()));
  }
  typeAt(index) {
    return new Type(native.schemaTypeAt(this._check(), index), this._owner);
  }
  findType(name) {
    return new Type(native.schemaFindType(this._check(), name), this._owner);
  }
  get declarations() {
    return native
      .schemaDeclarations(this._check())
      .map((handle) => new Declaration(handle, this._owner));
  }
}
export class Type extends BorrowedHandle {
  get info() {
    return wrapTypeInfo(native.typeInfo(this._check()), this._owner);
  }
  get fieldCount() {
    return Number(native.typeFieldCount(this._check()));
  }
  fieldAt(index) {
    return new Field(native.typeFieldAt(this._check(), index), this._owner);
  }
  get enumMemberCount() {
    return Number(native.typeEnumMemberCount(this._check()));
  }
  enumMemberAt(index) {
    return new EnumMember(native.typeEnumMemberAt(this._check(), index), this._owner);
  }
  get unionInfo() {
    return native.typeUnionInfo(this._check());
  }
}
export class Declaration extends BorrowedHandle {
  get info() {
    return wrapInfo(native.declarationInfo(this._check()), this._owner);
  }
  dependencyAt(index) {
    return native.declarationDependencyAt(this._check(), index);
  }
}
export class Field extends BorrowedHandle {
  get info() {
    return wrapInfo(native.fieldInfo(this._check()), this._owner);
  }
}
export class EnumMember extends BorrowedHandle {
  get info() {
    return wrapInfo(native.enumMemberInfo(this._check()), this._owner);
  }
}
function wrapInfo(info, owner) {
  if (info.type) info.type = new Type(info.type, owner);
  if (info.declaredType) info.declaredType = new Type(info.declaredType, owner);
  if (info.resolvedType) info.resolvedType = new Type(info.resolvedType, owner);
  if (info.defaultValue) info.defaultValue = new Value(info.defaultValue, owner);
  if (info.value) info.value = new Value(info.value, owner);
  return info;
}
function wrapTypeInfo(info, owner) {
  return {
    ...info,
    ...(info.underlying && { underlying: new Type(info.underlying, owner) }),
    arguments: info.arguments.map((handle) => new Type(handle, owner)),
    branches: info.branches.map((handle) => new Type(handle, owner)),
  };
}
