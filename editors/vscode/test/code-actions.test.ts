import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import "./vscode-mock";
import * as vscode from "vscode";
import { TlpsCodeActionProvider } from "../code-actions";

test("quick fixes cover the supported semantic diagnostic codes", () => {
  const provider = readFileSync(resolve(__dirname, "../code-actions.js"), "utf8");
  const codes = [
    "TLPS2004",
    "TLPS3001",
    "TLPS4002",
    "TLPS4004",
    "TLPS6004",
    "TLPS6009",
  ];
  for (const code of codes) assert.ok(provider.includes(`"${code}"`), `${code} has a quick fix`);
});

test("required-field quick fix derives the missing field from engine diagnostic text", async () => {
  const document = await vscode.workspace.openTextDocument({
    language: "tlps",
    content: "struct Point { x: int32; label: string }\nconst point = Point{x = 1}",
  });
  const diagnostic = {
    range: new vscode.Range(
      document.positionAt(document.getText().indexOf("Point{x")),
      document.positionAt(document.getText().length),
    ),
    message: "missing required struct field",
    code: "TLPS6004",
  } as vscode.Diagnostic;
  const fixes = new TlpsCodeActionProvider().provideCodeActions(document, diagnostic.range, {
    diagnostics: [diagnostic],
    triggerKind: vscode.CodeActionTriggerKind.Invoke,
    only: undefined,
  } as vscode.CodeActionContext);
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].title, "Add required field 'label'");
  const edit = fixes[0].edit!.get(document.uri)[0];
  assert.equal(applyEdits(document.getText(), [edit]), "struct Point { x: int32; label: string }\nconst point = Point{x = 1, label = \"\"}");
});

test("required-field quick fix inserts after braces inside string values", async () => {
  const source = 'struct Point { x: int32; label: string }\nconst point = Point{label = "}"}';
  const document = await vscode.workspace.openTextDocument({ language: "tlps", content: source });
  const start = source.indexOf("Point{");
  const diagnostic = {
    range: new vscode.Range(document.positionAt(start), document.positionAt(source.length)),
    message: "missing required struct field",
    code: "TLPS6004",
  } as vscode.Diagnostic;
  const fixes = new TlpsCodeActionProvider().provideCodeActions(document, diagnostic.range, {
    diagnostics: [diagnostic],
    triggerKind: vscode.CodeActionTriggerKind.Invoke,
    only: undefined,
  } as vscode.CodeActionContext);
  assert.equal(fixes.length, 1);
  const edit = fixes[0].edit!.get(document.uri)[0];
  const insertion = source.lastIndexOf("}");
  assert.equal(document.positionAt(insertion).line, edit.range.start.line);
  assert.equal(edit.range.start.character, document.positionAt(insertion).character);
  assert.ok(edit.range.start.character > source.split("\n")[1].indexOf("\"}\""));
  assert.equal(edit.newText, ", x = 0");
});

test("discriminator quick fix selects the matching union branch and emits valid object syntax", async () => {
  const source = 'struct TextValue { name: string }\nstruct CountValue { count: int32 }\n' +
    'type Value = TextValue | CountValue\nconst value: Value = { count: 1 }';
  const document = await vscode.workspace.openTextDocument({ language: "tlps", content: source });
  const offset = source.lastIndexOf("{ count");
  const diagnostic = {
    range: new vscode.Range(document.positionAt(offset), document.positionAt(offset + 1)),
    message: "discriminator required",
    code: "TLPS6009",
  } as vscode.Diagnostic;
  const fixes = new TlpsCodeActionProvider().provideCodeActions(document, diagnostic.range, {
    diagnostics: [diagnostic],
    triggerKind: vscode.CodeActionTriggerKind.Invoke,
    only: undefined,
  } as vscode.CodeActionContext);
  assert.equal(fixes.length, 1);
  const edit = fixes[0].edit!.get(document.uri)[0];
  assert.equal(edit.newText, ' "$type": "CountValue", ');
  const updated = applyEdits(source, [edit]);
  assert.equal(updated, source.replace("{ count: 1 }", '{ "$type": "CountValue", count: 1 }'));
});

test("discriminator quick fix ignores diagnostics outside the target initializer", async () => {
  const source = 'struct CountValue { count: int32 }\n' +
    'type Value = CountValue\nconst value: Value = { count: 1 }\nconst other = 2';
  const document = await vscode.workspace.openTextDocument({ language: "tlps", content: source });
  const offset = source.indexOf("other");
  const diagnostic = {
    range: new vscode.Range(document.positionAt(offset), document.positionAt(offset + "other".length)),
    message: "discriminator required",
    code: "TLPS6009",
  } as vscode.Diagnostic;
  const fixes = new TlpsCodeActionProvider().provideCodeActions(document, diagnostic.range, {
    diagnostics: [diagnostic],
    triggerKind: vscode.CodeActionTriggerKind.Invoke,
    only: undefined,
  } as vscode.CodeActionContext);
  assert.equal(fixes.length, 0);
});

test("discriminator quick fix declines ambiguous matching union branches", async () => {
  const source = 'struct FirstValue { count: int32 }\nstruct SecondValue { count: int32 }\n' +
    'type Value = FirstValue | SecondValue\nconst value: Value = { count: 1 }';
  const document = await vscode.workspace.openTextDocument({ language: "tlps", content: source });
  const offset = source.indexOf("{ count");
  const diagnostic = {
    range: new vscode.Range(document.positionAt(offset), document.positionAt(offset + 1)),
    message: "discriminator required",
    code: "TLPS6009",
  } as vscode.Diagnostic;
  const fixes = new TlpsCodeActionProvider().provideCodeActions(document, diagnostic.range, {
    diagnostics: [diagnostic],
    triggerKind: vscode.CodeActionTriggerKind.Invoke,
    only: undefined,
  } as vscode.CodeActionContext);
  assert.equal(fixes.length, 0);
});

test("unknown-struct quick fix uses the diagnostic identifier, not the word type", async () => {
  const source = "const point = Missing{x = 1}";
  const document = await vscode.workspace.openTextDocument({ language: "tlps", content: source });
  const start = source.indexOf("Missing");
  const diagnostic = {
    range: new vscode.Range(document.positionAt(start), document.positionAt(start + "Missing".length)),
    message: "unknown struct type",
    code: "TLPS4002",
  } as vscode.Diagnostic;
  const fixes = new TlpsCodeActionProvider().provideCodeActions(document, diagnostic.range, {
    diagnostics: [diagnostic],
    triggerKind: vscode.CodeActionTriggerKind.Invoke,
    only: undefined,
  } as vscode.CodeActionContext);
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].title, "Create struct 'Missing'");
  const edit = fixes[0].edit!.get(document.uri)[0];
  assert.equal(applyEdits(source, [edit]), "struct Missing {\n  x: int64\n}\n\n" + source);
});

function applyEdits(source: string, edits: Array<{ range: vscode.Range; newText: string }>): string {
  const offsetAt = (position: vscode.Position): number => {
    const lines = source.split("\n");
    return lines.slice(0, position.line).reduce((offset, line) => offset + line.length + 1, 0) +
      Math.min(position.character, lines[position.line]?.length ?? 0);
  };
  return [...edits]
    .map((edit) => ({
      start: offsetAt(edit.range.start),
      end: offsetAt(edit.range.end),
      text: edit.newText,
    }))
    .sort((left, right) => right.start - left.start)
    .reduce((result, edit) => result.slice(0, edit.start) + edit.text + result.slice(edit.end), source);
}
