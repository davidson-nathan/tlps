import type { ABSENT, TlpsNumber, Value } from "./index.mjs";

export interface Codec<T> {
  readonly decode: (value: Value | unknown, path?: string) => T;
  readonly encode: (value: T) => unknown;
}
export declare const t: {
  readonly string: Codec<string>;
  readonly bool: Codec<boolean>;
  readonly null: Codec<null>;
  readonly number: Codec<number | string | bigint | TlpsNumber>;
  readonly int8: Codec<bigint>;
  readonly uint8: Codec<bigint>;
  readonly int16: Codec<bigint>;
  readonly uint16: Codec<bigint>;
  readonly int32: Codec<bigint>;
  readonly uint32: Codec<bigint>;
  readonly int64: Codec<bigint>;
  readonly uint64: Codec<bigint>;
  readonly float32: Codec<number>;
  readonly float64: Codec<number>;
  array<T>(item: Codec<T>): Codec<readonly T[]>;
  map<T>(item: Codec<T>): Codec<Readonly<Record<string, T>>>;
  tuple<const C extends readonly Codec<unknown>[]>(...items: C):
    Codec<{ readonly [K in keyof C]: C[K] extends Codec<infer V> ? V : never }>;
  optional<T>(item: Codec<T>): Codec<T | typeof ABSENT | null>;
  enumOf<const V extends readonly (string | number)[]>(...values: V): Codec<V[number]>;
  struct<const S extends Record<string, Codec<unknown>>>(shape: S, options?: { strict?: boolean }):
    Codec<{ readonly [K in keyof S]: S[K] extends Codec<infer V> ? V : never }>;
  union<const C extends readonly Codec<unknown>[]>(...branches: C):
    Codec<C[number] extends Codec<infer V> ? V : never>;
};
export declare function decodeTyped<T>(source: string | Value, codec: Codec<T>): T;
