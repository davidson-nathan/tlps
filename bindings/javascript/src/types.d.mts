import type { Document, TlpsNumber, Value } from "./index.mjs";
import type { ABSENT } from "./index.mjs";

export type StatusCode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type DiagnosticCode = number;
export type ValueCategory = 1 | 2 | 3 | 4 | 5 | 6;
export type TypeCode =
  | 1
  | 2
  | 3
  | 4
  | 5
  | 6
  | 7
  | 8
  | 9
  | 10
  | 11
  | 12
  | 13
  | 14
  | 15
  | 16
  | 17
  | 18
  | 19
  | 20
  | 21
  | 22
  | 23;
export type AbsentSymbol = typeof ABSENT;
export type OptionalField<T> = T | AbsentSymbol;
export type Primitive = null | boolean | string | TlpsNumber | number | bigint;
export type TypedDocument<T> = { readonly document: Document; readonly value: T };
export type TypedValue<T> = Value & { readonly typedValue: T };
