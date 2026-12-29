import assert from "node:assert/strict";
import test from "node:test";
import "./vscode-mock";
import { completionData } from "../src/completions";
import { parse } from "../src/syntax";
import type { SchemaSnapshot } from "../src/schema";

const schema: SchemaSnapshot = {
  types: [
    {
      kind: "struct",
      name: "Point",
      label: "Point",
      fields: [
        { name: "x", type: "i32", required: true, optional: false, hasDefault: false },
        { name: "y", type: "i32", required: false, optional: false, hasDefault: true },
      ],
      members: [],
      branches: [],
      branchLabels: [],
      requiresDiscriminator: false,
    },
    {
      kind: "enum",
      name: "Mode",
      label: "Mode",
      fields: [],
      members: [{ name: "Fast" }, { name: "Slow" }],
      branches: [],
      branchLabels: [],
      requiresDiscriminator: false,
    },
  ],
};

test("struct instantiation completions include only fields not already present", () => {
  const source = "struct Point { x: i32; y: i32 = 0 }\nconst point: Point = Point{x = 1, }";
  const completions = completionData(parse(source), schema, source.length);
  assert.deepEqual(completions.map(({ label, insertText, detail }) => [label, insertText, detail]), [
    ["y", "y = ", "i32, defaulted"],
  ]);
});

test("enum value completions use the declared schema type", () => {
  const source = "enum Mode: string { Fast = \"fast\"; Slow = \"slow\" }\nconst mode: Mode = ";
  const completions = completionData(parse(source), schema, source.length);
  assert.deepEqual(completions.map(({ label, detail }) => [label, detail]), [
    ["Fast", "Mode enum member"],
    ["Slow", "Mode enum member"],
  ]);
});

test("type-position completions include builtins and schema-defined types", () => {
  const source = "const point: ";
  const labels = completionData(parse(source), schema, source.length).map(({ label }) => label);
  assert.ok(labels.includes("Point"));
  assert.ok(labels.includes("Mode"));
  assert.deepEqual(
    labels.filter((name) => !["Mode", "Point"].includes(name)).sort(),
    ["any", "array", "bool", "float32", "float64", "int16", "int32", "int64", "int8",
      "map", "null", "number", "optional", "string", "tuple", "uint16", "uint32", "uint64", "uint8"],
  );
});
