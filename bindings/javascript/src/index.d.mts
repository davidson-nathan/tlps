export interface WasmInitOptions {
  readonly wasmBinary?: Uint8Array | ArrayBuffer;
  readonly locateFile?: (path: string, prefix: string) => string;
}
export function init(options?: WasmInitOptions): Promise<void>;
export type NumberConversion = "number" | "bigint" | "string";
export interface DiagnosticSpan {
  readonly offset: bigint;
  readonly endOffset: bigint;
  readonly line: number;
  readonly column: number;
  readonly endLine: number;
  readonly endColumn: number;
  readonly label: string;
}
export interface Diagnostic {
  readonly code: number;
  readonly codeName?: string;
  readonly severity: number;
  readonly phase: number;
  readonly offset: bigint;
  readonly endOffset: bigint;
  readonly line: number;
  readonly column: number;
  readonly endLine: number;
  readonly endColumn: number;
  readonly path?: string;
  readonly origin?: string;
  readonly message: string;
  readonly related: readonly DiagnosticSpan[];
}
export class TlpsError extends Error {
  constructor(message: string, status?: number, diagnostics?: readonly Diagnostic[]);
  readonly status: number;
  readonly diagnostics: readonly Diagnostic[];
}
export class DiagnosticError extends TlpsError {
  constructor(message: string, status?: number, diagnostics?: readonly Diagnostic[]);
}
export class ClosedHandleError extends TlpsError {
  constructor(message?: string);
}
export class TlpsNumber {
  readonly lexeme: string;
  constructor(lexeme: string);
  toBigInt(): bigint;
  toInt64(): bigint;
  toUint64(): bigint;
  toSafeNumber(): number;
  toFloat32(): number;
  toFloat64(): number;
  canonical(): string;
}
export const ABSENT: unique symbol;
export type Absent = typeof ABSENT;
export interface ValueInfo {
  readonly category: number;
  readonly flags: number;
  readonly resolvedType?: Type | null;
  readonly declaredType?: Type | null;
  readonly dynamicType?: Type | null;
  readonly enumName?: string;
  readonly enumMember?: string;
  readonly reference?: string;
  readonly origin?: string;
  readonly structName?: string;
  readonly unionBranch?: string;
  readonly unionDiscriminator?: string;
  readonly unionDiscriminatorKey?: string;
  readonly unionPathCount?: bigint;
  readonly discriminatorOffset?: bigint;
  readonly discriminatorEndOffset?: bigint;
}
export class Value {
  readonly info: ValueInfo;
  readonly length: number;
  readonly scalar: null | boolean | string | TlpsNumber;
  readonly keys: readonly string[];
  readonly absentFields: readonly string[];
  readonly children: readonly Value[];
  get(key: string | number): Value | Absent;
  at(index: number): Value;
  unionPathAt(index: number): string;
  toJS(options?: { numbers?: NumberConversion }): unknown;
}
export interface ParseOptions {
  readonly limits?: Limits | object;
  readonly context?: Context;
}
export interface CanonicalOptions {
  readonly includeSchema?: boolean;
  readonly includeDefault?: boolean;
  readonly maxOutputBytes?: number | bigint;
}
export class Limits {
  constructor(values?: object);
}
export class EncodeOptions {
  constructor(values?: object);
}
export class Context implements Disposable {
  readonly closed: boolean;
  readonly handle: unknown;
  readonly limits: Limits;
  close(): void;
  [Symbol.dispose](): void;
}
export class Document implements Disposable {
  readonly closed: boolean;
  readonly root: Value;
  readonly source: string;
  readonly names: readonly string[];
  readonly defaultName: string | null;
  readonly defaultValue: Value | null;
  readonly declarations: readonly Declaration[];
  readonly schema: Schema;
  value(name: string): Value;
  canonical(options?: CanonicalOptions): string;
  canonicalWithDefault(name: string): string;
  close(): void;
  [Symbol.dispose](): void;
}
export class Schema {
  readonly typeCount: number;
  readonly declarations: readonly Declaration[];
  typeAt(index: number): Type;
  findType(name: string): Type;
}
export interface TypeInfo {
  readonly kind: number;
  readonly name: string;
  readonly canonical: string;
  readonly identity?: string;
  readonly flags: number;
  readonly underlying?: Type;
  readonly arguments: readonly Type[];
  readonly branches: readonly Type[];
}
export class Type {
  readonly info: TypeInfo;
  readonly fieldCount: number;
  readonly enumMemberCount: number;
  readonly unionInfo: Readonly<Record<string, unknown>>;
  fieldAt(index: number): Field;
  enumMemberAt(index: number): EnumMember;
}
export interface DeclarationInfo {
  readonly kind: number;
  readonly index: bigint;
  readonly name: string;
  readonly dependencyCount: bigint;
  readonly declaredType?: Type;
  readonly resolvedType?: Type;
  readonly reference?: string;
  readonly value?: Value;
}
export class Declaration {
  readonly info: DeclarationInfo;
  dependencyAt(index: number): string;
}
export class Field {
  readonly info: Readonly<Record<string, unknown>>;
}
export class EnumMember {
  readonly info: Readonly<Record<string, unknown>>;
}
export function toJS(value: Value, options?: { numbers?: NumberConversion }): unknown;
export function parse(source: string, options?: ParseOptions): Document;
export function parseStream(
  source: Iterable<string | Uint8Array> | AsyncIterable<string | Uint8Array>,
  options?: ParseOptions,
): Promise<Document>;
export function canonical(document: Document, options?: CanonicalOptions): string;
export interface StringifyOptions {
  name?: string;
  type?: string;
  default?: boolean;
  maxDepth?: number;
  maxOutputBytes?: number;
}
export function stringify(value: unknown, options?: StringifyOptions): string;
export function stringifyDefault(name: string, value: unknown, options?: StringifyOptions): string;
export interface NativeAbiInfo {
  readonly abiVersion: Readonly<{ major: number; minor: number }>;
  readonly languageContract: Readonly<{ major: number; minor: number }>;
  readonly publicBaseline: Readonly<{ major: number; minor: number }>;
  readonly canonicalFormat: Readonly<{ major: number; minor: number }>;
  readonly capabilities: Readonly<{ bits: bigint }>;
}
export interface NativeAddon {
  readonly numberMarker: symbol;
  abiGetInfo(): NativeAbiInfo;
  createContext(...args: unknown[]): unknown;
  closeContext(...args: unknown[]): unknown;
  contextLimits(...args: unknown[]): unknown;
  parse(...args: unknown[]): unknown;
  parseCallback(...args: unknown[]): unknown;
  canonical(...args: unknown[]): unknown;
  canonicalWithDefault(...args: unknown[]): unknown;
  close(...args: unknown[]): unknown;
  rootHandle(...args: unknown[]): unknown;
  source(...args: unknown[]): unknown;
  documentNames(...args: unknown[]): unknown;
  defaultName(...args: unknown[]): unknown;
  defaultValue(...args: unknown[]): unknown;
  declarations(...args: unknown[]): unknown;
  schemaHandle(...args: unknown[]): unknown;
  valueHandle(...args: unknown[]): unknown;
  schemaTypeCount(...args: unknown[]): unknown;
  schemaTypeAt(...args: unknown[]): unknown;
  schemaFindType(...args: unknown[]): unknown;
  schemaDeclarations(...args: unknown[]): unknown;
  typeInfo(...args: unknown[]): unknown;
  typeFieldCount(...args: unknown[]): unknown;
  typeFieldAt(...args: unknown[]): unknown;
  typeEnumMemberCount(...args: unknown[]): unknown;
  typeEnumMemberAt(...args: unknown[]): unknown;
  typeUnionInfo(...args: unknown[]): unknown;
  declarationInfo(...args: unknown[]): unknown;
  declarationDependencyAt(...args: unknown[]): unknown;
  fieldInfo(...args: unknown[]): unknown;
  enumMemberInfo(...args: unknown[]): unknown;
  valueInfo(...args: unknown[]): unknown;
  valueLength(...args: unknown[]): unknown;
  valueScalar(...args: unknown[]): unknown;
  fieldPresent(...args: unknown[]): unknown;
  valueField(...args: unknown[]): unknown;
  valueAt(...args: unknown[]): unknown;
  valueKeyAt(...args: unknown[]): unknown;
  absentFields(...args: unknown[]): unknown;
  valueChildren(...args: unknown[]): unknown;
  unionPathAt(...args: unknown[]): unknown;
}
export const native: Readonly<NativeAddon>;
export { t, decodeTyped } from "./codec.mjs";
export type { Codec } from "./codec.mjs";
export {
  isAbsent,
  isValue,
  isTlpsNumber,
  isDiagnosticError,
  isClosedHandleError,
  optional,
} from "./guards.mjs";
export type * from "./types.d.mts";
