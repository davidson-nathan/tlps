import assert from "node:assert/strict";
import test from "node:test";
import "./vscode-mock";
import { hoverData } from "../src/hover";
import type { SchemaSnapshot } from "../src/schema";
import { parse } from "../src/syntax";

const schema: SchemaSnapshot = {
  types: [
    {
      kind: "struct", name: "Weapon", label: "Weapon",
      fields: [
        { name: "name", type: "string", required: true, optional: false, hasDefault: false },
        { name: "damage", type: "i32", required: true, optional: false, hasDefault: false },
        { name: "weight", type: "f32", required: false, optional: true, hasDefault: false },
      ],
      members: [], branches: [], branchLabels: [], requiresDiscriminator: false,
    },
    {
      kind: "alias", name: "Damage", label: "i32", fields: [],
      members: [], branches: [], branchLabels: [], requiresDiscriminator: false,
    },
    {
      kind: "union", name: "Payload", label: "Weapon | string", fields: [],
      members: [], branches: ["Weapon", "string"], branchLabels: ["Weapon", "string"],
      requiresDiscriminator: true, discriminatorKey: "$type",
    },
    {
      kind: "enum", name: "Mode", label: "Mode", fields: [],
      members: [{ name: "Fast", value: "fast" }, { name: "Slow", value: "slow" }],
      branches: [], branchLabels: [], requiresDiscriminator: false,
    },
  ],
};

function at(source: string, needle: string, schemaSnapshot: SchemaSnapshot | undefined = schema): string {
  const offset = source.indexOf(needle);
  assert.notEqual(offset, -1);
  const result = hoverData(parse(source), schemaSnapshot, offset);
  assert.ok(result, `hover found for ${needle}`);
  return result.markdown;
}

test("hover describes constants and their references", () => {
  const source = "const count: i32 = 4\nconst copy = count";
  assert.match(at(source, "count"), /const count.*i32/);
  assert.match(at(source, "count", undefined), /const count/);
  const referenceOffset = source.lastIndexOf("count");
  assert.match(hoverData(parse(source), undefined, referenceOffset)?.markdown ?? "", /Declared on line 1/);
});

test("hover renders struct fields, aliases, unions, and enum members", () => {
  assert.match(at("struct Weapon { name: string }", "Weapon"), /Field \| Type \| Requirement/);
  assert.match(at("type Damage = i32", "Damage"), /type Damage/);
  assert.match(at("type Payload = Weapon | string", "Payload"), /Discriminator: `\$type`/);
  const source = "enum Mode: string { Fast = \"fast\"; Slow = \"slow\" }\nconst mode: Mode = \"fast\"";
  assert.match(at(source, '"fast"', schema), /Mode\.Fast/);
});

test("hover provides concise keyword and builtin type descriptions", () => {
  assert.match(at("struct Weapon {}", "struct"), /Declares a struct type/);
  assert.match(at("const count: int32 = 4", "int32"), /Built-in TLPS type/);
});

test("hover reports inferred numbers with canonical TLPS builtin names", () => {
  assert.match(at("const count = 4", "count", undefined), /`int64`/);
  assert.match(at("const ratio = 4.5", "ratio", undefined), /`float64`/);
});
