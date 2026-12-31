import { native } from "./native.mjs";
import { Document } from "./document.mjs";
import { DiagnosticError } from "./errors.mjs";
import { ClosedHandleError } from "./errors.mjs";
export { native };
export { TlpsError, DiagnosticError, ClosedHandleError } from "./errors.mjs";
export { TlpsNumber } from "./numbers.mjs";
export { Schema, Type, Declaration, Field, EnumMember } from "./schema.mjs";
export { Value, ABSENT } from "./value.mjs";
export { Document } from "./document.mjs";
export { toJS } from "./convert.mjs";
export { stringify, stringifyDefault } from "./encode.mjs";
export { t, decodeTyped } from "./codec.mjs";
export {
  isAbsent,
  isValue,
  isTlpsNumber,
  isDiagnosticError,
  isClosedHandleError,
  optional,
} from "./guards.mjs";
// Native bindings are ready when the module is imported.
export async function init(_options = undefined) {}
const streamReadChunkSize = 4096;
export class Limits {
  constructor(values = {}) {
    Object.assign(this, values);
    Object.freeze(this);
  }
}
export class EncodeOptions {
  constructor(values = {}) {
    Object.assign(this, values);
    Object.freeze(this);
  }
}
export class Context {
  #handle;
  constructor() {
    this.#handle = native.createContext();
    this.closed = false;
  }
  get handle() {
    if (this.closed) throw new ClosedHandleError();
    return this.#handle;
  }
  get limits() {
    if (this.closed) throw new ClosedHandleError();
    return new Limits(native.contextLimits(this.#handle));
  }
  close() {
    if (!this.closed) native.closeContext(this.#handle);
    this.closed = true;
    this.#handle = null;
  }
  [Symbol.dispose]() {
    this.close();
  }
}
export function parse(source, options = undefined) {
  if (typeof source !== "string") throw new TypeError("parse expects a string");
  try {
    return new Document(
      options === undefined
        ? native.parse(source)
        : native.parse(source, normalizeParseOptions(options)),
    );
  } catch (error) {
    if (error?.name === "DiagnosticError") {
      throw new DiagnosticError(error.message, error.status ?? 6, error.diagnostics ?? []);
    }
    throw error;
  }
}
export async function parseStream(source, options = undefined) {
  if (
    source == null ||
    (typeof source[Symbol.asyncIterator] !== "function" &&
      typeof source[Symbol.iterator] !== "function")
  ) {
    throw new TypeError("parseStream expects an iterable");
  }
  const iterator = source[Symbol.asyncIterator]?.() ?? source[Symbol.iterator]();
  const chunks = [];
  for (;;) {
    const { value, done } = await iterator.next();
    if (done) break;
    if (typeof value === "string") chunks.push(new TextEncoder().encode(value));
    else if (value instanceof Uint8Array) chunks.push(value);
    else throw new TypeError("stream chunks must be strings or Uint8Array values");
  }
  const bytes = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  let index = 0;
  let chunkOffset = 0;
  try {
    const normalized = options === undefined ? undefined : normalizeParseOptions(options);
    const read = () => {
      while (index < chunks.length) {
        const chunk = chunks[index];
        if (chunkOffset >= chunk.byteLength) {
          index++;
          chunkOffset = 0;
          continue;
        }
        const end = Math.min(chunkOffset + streamReadChunkSize, chunk.byteLength);
        const result = chunk.subarray(chunkOffset, end);
        chunkOffset = end;
        return result;
      }
      return null;
    };
    const parsed =
      normalized === undefined
        ? native.parseCallback(read)
        : native.parseCallback(read, normalized.context, normalized);
    return new Document(parsed);
  } catch (error) {
    if (error?.name === "DiagnosticError")
      throw new DiagnosticError(error.message, error.status ?? 6, error.diagnostics ?? []);
    throw error;
  }
}
export function canonical(document, options = undefined) {
  if (!(document instanceof Document)) throw new TypeError("canonical expects a Document");
  return document.canonical(options);
}
function normalizeParseOptions(options) {
  if (!options || typeof options !== "object")
    throw new TypeError("parse options must be an object");
  const normalized = { ...options };
  if (options.context instanceof Context) normalized.context = options.context.handle;
  if (options.limits instanceof Limits) normalized.limits = { ...options.limits };
  return normalized;
}
