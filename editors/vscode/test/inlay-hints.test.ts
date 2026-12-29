import assert from "node:assert/strict";
import test from "node:test";
import "./vscode-mock";
import { inlayHintData } from "../src/inlay-hints";
import type { AnalysisSnapshot } from "../src/analysis";
import type { SchemaSnapshot } from "../src/schema";
import { parse } from "../src/syntax";

const schema: SchemaSnapshot = {
  types: [
    {
      kind: "enum", name: "Mode", label: "Mode", fields: [],
      members: [{ name: "Fast", value: "fast" }],
      branches: [], branchLabels: [], requiresDiscriminator: false,
    },
    {
      kind: "struct", name: "Settings", label: "Settings",
      fields: [
        { name: "mode", type: "Mode", required: true, optional: false, hasDefault: false },
        { name: "retries", type: "i32", required: false, optional: false, hasDefault: true },
      ],
      members: [], branches: [], branchLabels: [], requiresDiscriminator: false,
    },
  ],
};

function snapshot(schemaOrigin: AnalysisSnapshot["schemaOrigin"] = "document"): AnalysisSnapshot {
  return {
    version: 1,
    schema,
    schemaOrigin,
    diagnostics: [],
  };
}

test("inlay hints show inferred types, enum members, and omitted defaulted fields", () => {
  const source = 'enum Mode: string { Fast = "fast" }\n' +
    'struct Settings { mode: Mode; retries: i32 = 3 }\n' +
    'const settings = Settings{mode = "fast"}\n' +
    "const count = 1";
  const result = inlayHintData(parse(source), {
    ...snapshot(),
    schema: {
      ...schema,
      valueFacts: [{ name: "settings", resolvedType: "Settings" }, { name: "count", resolvedType: "i64" }],
    } as SchemaSnapshot,
  });
  // The enum hint and the defaults hint share an offset because no space
  // precedes the closing brace; the tie-break keeps content before closing.
  const modeHint = result.find(({ label }) => label === " Mode.Fast");
  const defaultsHint = result.find(({ label }) => label.startsWith(" defaults:"));
  assert.ok(modeHint && defaultsHint);
  assert.equal(modeHint.offset, defaultsHint.offset);
  assert.deepEqual(result.map(({ label }) => label), [
    ": Settings",
    " Mode.Fast",
    " defaults: retries",
    ": i64",
  ]);
});

test("stale schema snapshots suppress all inlay hints", () => {
  const source = "const count = 1";
  const stale = {
    ...snapshot("stale"),
    schema: {
      ...schema,
      valueFacts: [{ name: "count", resolvedType: "i64" }],
    } as SchemaSnapshot,
  };
  assert.deepEqual(inlayHintData(parse(source), stale), []);
});
