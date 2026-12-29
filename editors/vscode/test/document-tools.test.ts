import assert from "node:assert/strict";
import test from "node:test";
import { addField, compareCanonical, deleteEntry, mergeDocuments, replaceValue, validValue, valueTargets } from "../src/document-tools";

test("comparison reports nested changes and schema fields", () => {
  const a = 'struct Server { port: int32; host: string };\nconst server = { port: 1 };';
  const b = 'struct Server { port: int64; host: string };\nconst server = { port: 2, enabled: true };';
  assert.deepEqual(compareCanonical(a, b).map(({ path, kind }) => [path, kind]), [
    ["Server.port", "changed"], ["server.port", "changed"], ["server.enabled", "added"],
  ]);
});

test("merge preserves source comments and rejects conflicts", () => {
  const left = "// left\nconst a = 1;\ndefault a;\n";
  const right = "// right\nconst b = 2;\n";
  const merged = mergeDocuments(left, right, "const a = 1;\ndefault a;", "const b = 2;");
  assert.match(merged, /\/\/ left/);
  assert.match(merged, /\/\/ right/);
  assert.ok(merged.indexOf("const b") < merged.indexOf("default a"));
  assert.throws(() => mergeDocuments("const a = 1;", "const a = 2;", "const a = 1;", "const a = 2;"), /Conflicting/);
});

test("structured edits replace, add and delete collection entries", () => {
  const source = 'const config = { a: 1, b: [2, 3] };';
  const targets = valueTargets(source);
  const target = (label: string) => {
    const found = targets.find((t) => t.label === label);
    assert.ok(found, label);
    return found;
  };
  assert.equal(replaceValue(source, target("config.a"), "4"), source.replace("a: 1", "a: 4"));
  assert.equal(deleteEntry(source, target("config.b[0]")), 'const config = { a: 1, b: [ 3] };');
  assert.match(addField(source, target("config"), "other", "true"), /"other": true/);
  assert.equal(validValue("1; const injected = 2"), false);
  assert.throws(() => addField(source, target("config"), "a", "1"), /already exists/);
});
