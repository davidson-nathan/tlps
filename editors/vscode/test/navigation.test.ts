import assert from "node:assert/strict";
import test from "node:test";
import "./vscode-mock";
import * as vscode from "vscode";
import {
  TlpsDefinitionProvider,
  TlpsReferenceProvider,
  TlpsRenameProvider,
} from "../src/navigation";

const source = [
  "struct User { name: string }",
  "type Alias = User",
  "const user = User{name = \"Ada\"}",
  "const copy = user",
  "default user",
].join("\n");

async function documentFor(text = source): Promise<vscode.TextDocument> {
  return vscode.workspace.openTextDocument({ language: "tlps", content: text });
}

function positionOf(document: vscode.TextDocument, text: string, occurrence = 0): vscode.Position {
  let offset = -1;
  let from = 0;
  for (let index = 0; index <= occurrence; index++) {
    offset = document.getText().indexOf(text, from);
    assert.notEqual(offset, -1);
    from = offset + text.length;
  }
  return document.positionAt(offset);
}

test("definitions and references follow syntax identifier sites", async () => {
  const document = await documentFor();
  const definitionProvider = new TlpsDefinitionProvider();
  const referenceProvider = new TlpsReferenceProvider();
  const userPosition = positionOf(document, "User", 2);
  const definitions = definitionProvider.provideDefinition(document, userPosition);
  assert.deepEqual(definitions.map((location) => document.getText(location.range)), ["User"]);
  const references = referenceProvider.provideReferences(
    document,
    userPosition,
    { includeDeclaration: false },
  );
  assert.deepEqual(references.map((location) => document.getText(location.range)), ["User", "User"]);
  const included = referenceProvider.provideReferences(
    document,
    userPosition,
    { includeDeclaration: true },
  );
  assert.equal(included.length, 3);
  assert.deepEqual(
    definitionProvider.provideDefinition(document, positionOf(document, "string")),
    [],
    "builtin type names do not resolve as declarations",
  );
});

test("rename edits definitions and syntax references while refusing invalid names", async () => {
  const document = await documentFor();
  const provider = new TlpsRenameProvider();
  const position = positionOf(document, "User");
  assert.deepEqual(provider.prepareRename(document, position), {
    range: new vscode.Range(document.positionAt(source.indexOf("User")), document.positionAt(source.indexOf("User") + 4)),
    placeholder: "User",
  });
  const edits = provider.provideRenameEdits(document, position, "Account");
  assert.ok(edits);
  assert.equal(edits.get(document.uri).length, 3);
  for (const invalid of ["", "has space", "9User", "user-name", "struct", "true"]) {
    assert.equal(provider.provideRenameEdits(document, position, invalid), undefined, invalid);
  }
  for (const invalid of [
    "any", "null", "bool", "string", "number", "int8", "int16", "int32", "int64",
    "uint8", "uint16", "uint32", "uint64", "float32", "float64", "array", "map", "tuple", "optional",
  ]) {
    assert.equal(provider.provideRenameEdits(document, position, invalid), undefined, invalid);
  }
  const collision = await documentFor(`${source}\nstruct Account { id: string }`);
  assert.equal(
    provider.provideRenameEdits(collision, positionOf(collision, "User"), "Account"),
    undefined,
    "type renames cannot collide with declarations in the same namespace",
  );
  const valueCollision = await documentFor(`${source}\nconst Account = 1`);
  assert.equal(provider.provideRenameEdits(valueCollision, positionOf(valueCollision, "User"), "Account"), undefined);
  assert.ok(provider.prepareRename(document, positionOf(document, "name")));
  assert.equal(provider.prepareRename(document, positionOf(document, "\"Ada\"")), undefined);
});

test("field rename follows declaration and unquoted syntax keys only", async () => {
  const document = await documentFor();
  const provider = new TlpsRenameProvider();
  const edits = provider.provideRenameEdits(document, positionOf(document, "name"), "label");
  assert.ok(edits);
  assert.equal(edits.get(document.uri).length, 2);
  assert.equal(
    provider.provideRenameEdits(document, positionOf(document, "name"), "default"),
    undefined,
  );
});
