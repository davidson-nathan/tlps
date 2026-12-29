import assert from "node:assert/strict";
import test from "node:test";
import "./vscode-mock";
import * as vscode from "vscode";
import { workspaceSites, symbolScore } from "../src/workspace-symbols";
import { convertDiagnostics, diagnosticCategory } from "../src/diagnostics";
import { TlpsDefinitionProvider, TlpsReferenceProvider, TlpsRenameProvider } from "../src/navigation";

test("workspace symbols include declarations and scoped members with UTF-16 positions", () => {
  const source = '// 😀\nstruct Point { x: int32 }\nenum Mode: string { Fast = "fast" }\nconst p = 1;';
  const sites = workspaceSites(source);
  assert.deepEqual(sites.map(({ name, container, kind }) => [name, container, kind]), [
    ["Point", "", "struct"], ["x", "Point", "field"], ["Mode", "", "enum"],
    ["Fast", "Mode", "member"], ["p", "", "constant"],
  ]);
  assert.equal(sites[0].line, 1);
  assert.equal(sites[0].character, 7);
  assert.equal(source.slice(sites[0].start, sites[0].end), "Point");
  assert.ok(symbolScore("Point", "pt") !== undefined);
  assert.equal(symbolScore("Point", "xyz"), undefined);
  assert.ok(symbolScore("Point", "point")! < symbolScore("Point", "pt")!);
});

test("diagnostics categorize phases and link a missing field to its declaration", () => {
  const source = "struct Point { x: int32 } const p = Point{};";
  const start = source.lastIndexOf("Point");
  const [diagnostic] = convertDiagnostics(source, [{ code: 6004, phase: 5, message: "missing required struct field",
    offset: start, endOffset: start + 7 }]);
  assert.equal(diagnostic.category, "Validation");
  assert.deepEqual(diagnostic.related.map((link) => source.slice(link.range.start, link.range.end)), ["Point", "x"]);
  assert.equal(diagnosticCategory(2, "TLPS2001"), "Syntax");
  assert.equal(diagnosticCategory(undefined, "TLPS7002"), "Limits");
});

test("field references and rename are scoped to their declaring struct", async () => {
  const source = 'struct A { name: string }\nstruct B { name: string }\n' +
    'const a = A{name = "a"};\nconst b = B{name = "b"};\nconst copy: A = { "name": "c" };\ndefault a;';
  const doc = await vscode.workspace.openTextDocument({ language: "tlps", content: source });
  const pos = doc.positionAt(source.indexOf("name"));
  const edits = new TlpsRenameProvider().provideRenameEdits(doc, pos, "label")!;
  assert.equal(edits.get(doc.uri).length, 3);
  assert.equal(edits.get(doc.uri).filter((edit) => edit.newText === '"label"').length, 1);
  const definitions = new TlpsDefinitionProvider().provideDefinition(doc, doc.positionAt(source.lastIndexOf("default a") + 8));
  assert.equal(doc.getText(definitions[0].range), "a");
  const refs = new TlpsReferenceProvider().provideReferences(doc, pos, { includeDeclaration: false });
  assert.equal(refs.length, 2);
});
