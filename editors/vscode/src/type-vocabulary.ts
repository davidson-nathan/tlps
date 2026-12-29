export const builtinTypeNames = [
  "any",
  "null",
  "bool",
  "string",
  "number",
  "int8",
  "int16",
  "int32",
  "int64",
  "uint8",
  "uint16",
  "uint32",
  "uint64",
  "float32",
  "float64",
  "array",
  "map",
  "tuple",
  "optional",
] as const;

export const builtinTypes = new Set<string>(builtinTypeNames);
