import { ClosedHandleError } from "./errors.mjs";
import { native } from "./native.mjs";
import { Value } from "./value.mjs";
import { Schema, Declaration } from "./schema.mjs";
export class Document {
  #handle;
  constructor(handle) {
    this.#handle = handle;
  }
  get closed() {
    return this.#handle === null;
  }
  get handle() {
    if (!this.#handle) throw new ClosedHandleError();
    return this.#handle;
  }
  get root() {
    return new Value(native.rootHandle(this.handle), this);
  }
  get source() {
    return native.source(this.handle);
  }
  get names() {
    return native.documentNames(this.handle);
  }
  get defaultName() {
    return native.defaultName(this.handle);
  }
  get defaultValue() {
    const handle = native.defaultValue(this.handle);
    return handle === null ? null : new Value(handle, this);
  }
  get declarations() {
    return native.declarations(this.handle).map((handle) => new Declaration(handle));
  }
  get schema() {
    return new Schema(native.schemaHandle(this.handle), this);
  }
  value(name) {
    return new Value(native.valueHandle(this.handle, name), this);
  }
  canonical(options = undefined) {
    return options === undefined
      ? native.canonical(this.handle)
      : native.canonical(this.handle, options);
  }
  canonicalWithDefault(name) {
    return native.canonicalWithDefault(this.handle, name);
  }
  close() {
    if (this.#handle) native.close(this.#handle);
    this.#handle = null;
  }
  [Symbol.dispose]() {
    this.close();
  }
}
