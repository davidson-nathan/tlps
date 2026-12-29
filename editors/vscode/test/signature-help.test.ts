import assert from "node:assert/strict";
import test from "node:test";
import "./vscode-mock";
import { signatureHelpData } from "../src/signature-help";
import type { SchemaSnapshot } from "../src/schema";
import { parse } from "../src/syntax";

const schema: SchemaSnapshot = {
  types: [{
    kind: "struct", name: "Weapon", label: "Weapon",
    fields: [
      { name: "name", type: "string", required: true, optional: false, hasDefault: false },
      { name: "damage", type: "int32", required: true, optional: false, hasDefault: false },
      { name: "weight", type: "float32", required: false, optional: true, hasDefault: false },
    ],
    members: [], branches: [], branchLabels: [], requiresDiscriminator: false,
  }],
};

test("signature help lists struct fields and activates the field under the cursor", () => {
  const source = 'const weapon = Weapon{name = "x", damage = 1}';
  const offset = source.indexOf("damage") + 2;
  const help = signatureHelpData(parse(source), schema, offset);
  assert.deepEqual(help, {
    label: "Weapon{name: string, damage: int32, weight: float32}",
    documentation: "Fields of struct `Weapon`.",
    parameters: [
      { label: "name", documentation: "string; required" },
      { label: "damage", documentation: "int32; required" },
      { label: "weight", documentation: "float32; optional" },
    ],
    activeParameter: 1,
  });
});

test("signature help selects the next unused field at an entry boundary", () => {
  const source = 'const weapon = Weapon{name = "x", }';
  const help = signatureHelpData(parse(source), schema, source.indexOf(",") + 1);
  assert.equal(help?.activeParameter, 1);
});

test("signature help is absent outside a known struct instantiation", () => {
  assert.equal(signatureHelpData(parse("const value = { name: 1 }"), schema, 20), undefined);
  assert.equal(signatureHelpData(parse("const value = Weapon{}"), undefined, 23), undefined);
});
