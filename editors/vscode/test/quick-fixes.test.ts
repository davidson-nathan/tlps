import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import "./vscode-mock";
import * as vscode from "vscode";
import { improvesDiagnostics, TlpsCodeActionProvider, ValidatedCodeActions } from "../src/quick-fixes";
import { convertDiagnostics } from "../src/diagnostics";
import { EngineSession } from "../src/engine";
import { diagnosticMessage } from "../src/diagnostic-guidance";

test("default quick fix moves the declaration after all declarations and preserves its comment", async () => {
  const source = "default selected // entry\nconst selected = 2\nconst other = 1";
  const document = await vscode.workspace.openTextDocument({ language: "tlps", content: source });
  const diagnostic = {
    range: new vscode.Range(document.positionAt(0), document.positionAt(7)),
    message: "default declaration must be final",
    code: "TLPS4004",
  } as vscode.Diagnostic;
  const fixes = new TlpsCodeActionProvider().provideCodeActions(document, diagnostic.range, {
    diagnostics: [diagnostic], triggerKind: vscode.CodeActionTriggerKind.Invoke, only: undefined,
  } as vscode.CodeActionContext);
  assert.equal(applyEdits(source, fixes[0].edit!.get(document.uri)),
    "const selected = 2\nconst other = 1\ndefault selected // entry\n");
});

test("unknown type diagnostics offer a spelling correction", async () => {
  const source = 'type Label = string;\nconst x: Lable = "hi";';
  const document = await vscode.workspace.openTextDocument({ language: "tlps", content: source });
  const start = source.indexOf("Lable");
  const diagnostic = {
    range: new vscode.Range(document.positionAt(start), document.positionAt(start + 5)),
    message: diagnosticMessage(source, start, "unknown type", start + 5),
    code: "TLPS4001",
  } as vscode.Diagnostic;
  const fixes = new TlpsCodeActionProvider().provideCodeActions(document, diagnostic.range, {
    diagnostics: [diagnostic], triggerKind: vscode.CodeActionTriggerKind.Invoke, only: undefined,
  } as vscode.CodeActionContext);
  assert.equal(fixes[0]?.title, "Change type to 'Label'");
  assert.equal(applyEdits(source, fixes[0].edit!.get(document.uri)), source.replace("Lable", "Label"));
});

test("final return quick fix selects an existing constant", async () => {
  const source = 'const conf = { name: "usage-samples" };\nreturn conf; // keep';
  const document = await vscode.workspace.openTextDocument({ language: "tlps", content: source });
  const start = source.indexOf("return");
  const diagnostic = {
    range: new vscode.Range(document.positionAt(start), document.positionAt(start + 6)),
    message: diagnosticMessage(source, start, "expected declaration"),
    code: "TLPS2001",
  } as vscode.Diagnostic;
  const fixes = new TlpsCodeActionProvider().provideCodeActions(document, diagnostic.range, {
    diagnostics: [diagnostic],
    triggerKind: vscode.CodeActionTriggerKind.Invoke,
    only: undefined,
  } as vscode.CodeActionContext);
  assert.equal(fixes.length, 1);
  assert.equal(fixes[0].title, "Select 'conf' as the default");
  assert.equal(applyEdits(source, fixes[0].edit!.get(document.uri)),
    'const conf = { name: "usage-samples" };\ndefault conf; // keep');
});

test("quick fixes cover the supported semantic diagnostic codes", () => {
  const provider = readFileSync(resolve(__dirname, "../../out/quick-fixes.js"), "utf8");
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

test("quick fixes resolve real native diagnostics", async () => {
  const engine = new EngineSession();
  try {
    const deadline = Date.now() + 10_000;
    while (engine.status.state === "starting" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assert.equal(engine.status.state, "ready", engine.status.message);
    const cases = [
      ["const x 1;", "Insert '='", "const x = 1;"],
      ["const x = [1 2];", "Insert ','", "const x = [1, 2];"],
      ['const x = "hello', "Close string", 'const x = "hello"'],
      ["/* hello", "Close block comment", "/* hello*/"],
      ["const config = 1; const x = confrg;", "Change reference to 'config'", "const config = 1; const x = config;"],
      ["const config = 1; default confrg;", "Change reference to 'config'", "const config = 1; default config;"],
      ["const x = [];", "Annotate 'x' as array<any>", "const x: array<any> = [];"],
      ["const x = {};", "Annotate 'x' as map<any>", "const x: map<any> = {};"],
      ["type X = string | string;", "Remove duplicate union branch 'string'", "type X = string;"],
    ];
    const provider = new ValidatedCodeActions(new TlpsCodeActionProvider(), engine);
    for (const [source, title, expected] of cases) {
      const document = await vscode.workspace.openTextDocument({ language: "tlps", content: source });
      const snapshot = await engine.analyze(source);
      assert.ok(snapshot?.diagnostics.length, source);
      const records = convertDiagnostics(source, snapshot.diagnostics);
      const diagnostics = records.map((record) => ({
        code: record.code,
        message: record.message,
        range: new vscode.Range(document.positionAt(record.range.start), document.positionAt(record.range.end)),
      } as vscode.Diagnostic));
      const actions = await provider.provideCodeActions(document, diagnostics[0].range, {
        diagnostics, triggerKind: vscode.CodeActionTriggerKind.Invoke, only: undefined,
      } as vscode.CodeActionContext, { isCancellationRequested: false } as vscode.CancellationToken);
      const fix = actions.find((item) => item.title === title);
      assert.ok(fix?.edit, `${source}: ${actions.map((item) => item.title).join(", ")}`);
      let updated = source;
      const edits = fix.edit.get(document.uri).sort((a, b) => document.offsetAt(b.range.start) - document.offsetAt(a.range.start));
      for (const edit of edits) {
        updated = updated.slice(0, document.offsetAt(edit.range.start)) + edit.newText +
          updated.slice(document.offsetAt(edit.range.end));
      }
      assert.equal(updated, expected);
      assert.deepEqual((await engine.analyze(updated))?.diagnostics, [], source);
    }
  } finally {
    engine.dispose();
  }
});

test("quick fix validation requires fewer diagnostics and no new messages", () => {
  const a = { code: 6004, message: "missing field" };
  const b = { code: 6001, message: "wrong type" };
  assert.equal(improvesDiagnostics([a, b], [b]), true);
  assert.equal(improvesDiagnostics([a], []), true);
  assert.equal(improvesDiagnostics([a], [b]), false);
  assert.equal(improvesDiagnostics([a, a], [a, a]), false);
});
