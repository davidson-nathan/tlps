import * as assert from "node:assert/strict";
import * as vscode from "vscode";
import { TlpsDocumentFormattingProvider } from "../src/format";

export async function run(): Promise<void> {
  const extension = vscode.extensions.getExtension("nathansan.tlps");
  assert.ok(extension);
  await extension.activate();
  const waitUntilReady = async (): Promise<void> => {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
        const session: { status: { state: string; message: string } } | undefined = (extension.exports as {
         engineSession?: () => { status: { state: string; message: string } };
        }).engineSession?.();
      if (session?.status.state === "ready") return;
      if (session?.status.state === "unavailable") {
        assert.fail(`engine unavailable: ${session.status.message}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.fail("engine did not become ready inside the extension host");
  };
  await waitUntilReady();

  const commands = await vscode.commands.getCommands(true);
  for (const command of ["tlps.query", "tlps.previewJson", "tlps.exportJson", "tlps.copyJson",
    "tlps.canonicalPreview", "tlps.formatCanonical", "tlps.compare", "tlps.merge", "tlps.editValue",
    "tlps.schemaSearch", "tlps.schemaFilter", "tlps.schemaExpand", "tlps.inspect", "tlps.setDefault"]) {
    assert.ok(commands.includes(command), `command ${command} is registered`);
  }
  const lensDocument = await vscode.workspace.openTextDocument({ language: "tlps", content: "const sample = 1;" });
  const lenses = await vscode.commands.executeCommand<vscode.CodeLens[]>("vscode.executeCodeLensProvider", lensDocument.uri);
  assert.ok(lenses?.some((lens) => lens.command?.command === "tlps.previewNamed"), "constant preview CodeLens is available");
  const workspaceSymbols = await vscode.commands.executeCommand<vscode.SymbolInformation[]>(
    "vscode.executeWorkspaceSymbolProvider", "sample");
  assert.ok(workspaceSymbols?.some((symbol) => symbol.name === "sample"), "workspace symbols include open documents");
  const document = await vscode.workspace.openTextDocument({
    language: "tlps",
    content: "struct Point {\n  x = 1;\n}\nconst sample = { value: Point{} };",
  });
  assert.equal(document.languageId, "tlps");

  const manifest = extension.packageJSON as {
    icon: string;
    contributes: {
      commands: Array<{ command: string }>;
      views: Record<string, Array<{ id: string; name: string }>>;
      languages: Array<{
        id: string;
        icon: { light: string; dark: string };
      }>;
    };
  };
  const language = manifest.contributes.languages.find((item) => item.id === "tlps");
  assert.ok(language);
  for (const icon of [manifest.icon, language.icon.light, language.icon.dark]) {
    const iconUri = vscode.Uri.joinPath(extension.extensionUri, icon);
    await vscode.workspace.fs.stat(iconUri);
    assert.equal(iconUri.scheme, extension.extensionUri.scheme);
  }
  assert.equal(
    vscode.workspace.getConfiguration("editor", { uri: document.uri, languageId: "tlps" }).get("wordBasedSuggestions"),
    "off",
  );
  assert.ok(
    manifest.contributes.views.tlps.some((view) =>
      view.id === "tlps.schemaExplorer" && view.name === "Schema Explorer"),
    "Schema Explorer view is contributed",
  );
  for (const command of ["tlps.copyCanonical", "tlps.showEngineStatus", "tlps.restartEngine"]) {
    assert.ok(
      manifest.contributes.commands.some((item) => item.command === command),
      `${command} is contributed`,
    );
  }

  const items = await vscode.commands.executeCommand<vscode.CompletionList>(
    "vscode.executeCompletionItemProvider",
    document.uri,
    new vscode.Position(0, document.lineAt(0).text.length),
  );
  assert.ok(items, "completion provider returns a list");
  assert.ok(items.items.length > 0, "language snippets are available as completions");
  const waitForSchemaCompletions = async (): Promise<vscode.CompletionList | undefined> => {
    const pointOpen = document.getText().indexOf("Point{}") + "Point{".length;
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const result = await vscode.commands.executeCommand<vscode.CompletionList>(
        "vscode.executeCompletionItemProvider",
        document.uri,
        document.positionAt(pointOpen),
      );
      if (result?.items.some((item) => item.label === "x")) return result;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return undefined;
  };
  const schemaCompletions = await waitForSchemaCompletions();
  assert.ok(
    schemaCompletions?.items.some((item) => item.label === "x" && item.insertText === "x = "),
    "schema-aware completions suggest missing struct fields",
  );
  await vscode.window.showTextDocument(document);
  const pointOffset = document.getText().indexOf("Point");
  const activeEditor = vscode.window.activeTextEditor;
  assert.ok(activeEditor);
  activeEditor.selection = new vscode.Selection(
    document.positionAt(pointOffset),
    document.positionAt(pointOffset + "Point".length),
  );
  await vscode.commands.executeCommand("tlps.copyCanonical");
  assert.equal(await vscode.env.clipboard.readText(), "Point", "canonical schema command copies a type label");
  await vscode.commands.executeCommand("tlps.showEngineStatus");
  const restartRequested = await vscode.commands.executeCommand<boolean>("tlps.restartEngine");
  assert.equal(typeof restartRequested, "boolean", "engine restart command reports whether restart was accepted");
  if (restartRequested) await waitUntilReady();
  const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>(
    "vscode.executeDocumentSymbolProvider",
    document.uri,
  );
  assert.ok(symbols?.length, "symbol provider returns declarations");
  const definitionLocations = await vscode.commands.executeCommand<vscode.Location[]>(
    "vscode.executeDefinitionProvider",
    document.uri,
    document.positionAt(document.getText().indexOf("Point{}")),
  );
  assert.ok(definitionLocations?.length, "definition provider resolves struct instantiations");
  const referenceLocations = await vscode.commands.executeCommand<vscode.Location[]>(
    "vscode.executeReferenceProvider",
    document.uri,
    document.positionAt(document.getText().indexOf("Point{}")),
    { includeDeclaration: true },
  );
  assert.ok(referenceLocations?.length, "reference provider returns syntax references");
  const renameEdits = await vscode.commands.executeCommand<vscode.WorkspaceEdit>(
    "vscode.executeDocumentRenameProvider",
    document.uri,
    document.positionAt(document.getText().indexOf("Point{}")),
    "Coordinate",
  );
  assert.ok(renameEdits?.get(document.uri).length, "rename provider edits declarations and references");
  const folds = await vscode.commands.executeCommand<vscode.FoldingRange[]>(
    "vscode.executeFoldingRangeProvider",
    document.uri,
  );
  assert.ok(folds?.length, "folding provider returns ranges");
  const selections = await vscode.commands.executeCommand<vscode.SelectionRange[]>(
    "vscode.executeSelectionRangeProvider",
    document.uri,
    [new vscode.Position(1, 2)],
  );
  assert.ok(selections?.[0]?.parent, "selection provider returns nested ranges");
  const semantic = await vscode.commands.executeCommand<vscode.SemanticTokens>(
    "vscode.provideDocumentSemanticTokens",
    document.uri,
  );
  assert.ok(semantic?.data.length, "semantic token provider returns tokens");
  const hintDocument = await vscode.workspace.openTextDocument({
    language: "tlps",
    content: 'enum Mode: string { Fast = "fast" }\n' +
      'struct Settings { mode: Mode; retries: int32 = 3 }\n' +
      'const settings = Settings{mode = "fast"}\n' +
      "const count = 1",
  });
  const waitForHints = async (): Promise<vscode.InlayHint[] | undefined> => {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const result = await vscode.commands.executeCommand<vscode.InlayHint[]>(
        "vscode.executeInlayHintProvider",
        hintDocument.uri,
        new vscode.Range(new vscode.Position(0, 0), hintDocument.positionAt(hintDocument.getText().length)),
      );
      if (result?.some((hint) => String(hint.label).includes("defaults: retries"))) return result;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return undefined;
  };
  const hints = await waitForHints();
  assert.ok(hints?.some((hint) => String(hint.label) === ": Settings"), "inlay hints show inferred types");
  assert.ok(hints?.some((hint) => String(hint.label).includes("Mode.Fast")), "inlay hints identify enum members");
  assert.ok(hints?.some((hint) => String(hint.label).includes("defaults: retries")),
    "inlay hints show omitted defaulted fields");
  const helpDocument = await vscode.workspace.openTextDocument({
    language: "tlps",
    content: 'struct Weapon { name: string; damage: int32 }\nconst weapon = Weapon{name = "x", damage = 1}',
  });
  const weaponPosition = helpDocument.positionAt(helpDocument.getText().indexOf("Weapon"));
  const hovers = await vscode.commands.executeCommand<vscode.Hover[]>(
    "vscode.executeHoverProvider",
    helpDocument.uri,
    weaponPosition,
  );
  assert.ok(hovers?.some((hover) => hover.contents.length > 0), "hover provider returns content");
  const damagePosition = helpDocument.positionAt(helpDocument.getText().indexOf("damage =") + 2);
  let signature: vscode.SignatureHelp | undefined;
  const signatureDeadline = Date.now() + 5_000;
  while (Date.now() < signatureDeadline) {
    signature = await vscode.commands.executeCommand<vscode.SignatureHelp>(
      "vscode.executeSignatureHelpProvider",
      helpDocument.uri,
      damagePosition,
      "{",
    );
    if (signature?.signatures[0]?.parameters.length) break;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.ok(signature?.signatures[0]?.parameters.length, "signature help returns struct fields");
  assert.equal(signature.activeParameter, 1, "signature help highlights the field under the cursor");

  assert.ok(
    manifest.contributes.commands.some((command: { command: string }) => command.command === "tlps.validate"),
    "validation command is contributed",
  );
  assert.ok(
    manifest.contributes.commands.some((command: { command: string }) => command.command === "tlps.format"),
    "format command is contributed",
  );
  const formatDocument = await vscode.workspace.openTextDocument({
    language: "tlps",
    content: "const value={key:1};\n",
  });
  const formatEdits = new TlpsDocumentFormattingProvider().provideDocumentFormattingEdits(formatDocument);
  assert.equal(formatEdits.length, 1, "format provider returns one edit");
  assert.ok(formatEdits[0].range.start.character > 0, "format edit starts at the first changed character");
  assert.ok(
    formatEdits[0].range.end.character < formatDocument.lineAt(0).text.length,
    "format edit preserves the unchanged suffix",
  );
  await vscode.window.showTextDocument(formatDocument);
  await vscode.commands.executeCommand("tlps.format");
  const formatDeadline = Date.now() + 3000;
  while (formatDocument.getText() === "const value={key:1};\n" && Date.now() < formatDeadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.match(formatDocument.getText(), /^const value = \{\n[ \t]+key: 1\n\};\n$/);

  const validationDocument = await vscode.workspace.openTextDocument({
    language: "tlps",
    content: "struct Point { x: int32 }\nconst p = Point{z = 5}",
  });
  await vscode.window.showTextDocument(validationDocument);
  const waitForDiagnostic = async (expected: boolean): Promise<void> => {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      const diagnostics = vscode.languages.getDiagnostics(validationDocument.uri);
      if (diagnostics.some((item) => item.code === "TLPS2004") === expected) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.fail(`expected TLPS2004 diagnostic state: ${expected}`);
  };
  await waitForDiagnostic(true);
  const categorized = vscode.languages.getDiagnostics(validationDocument.uri).find((item) => item.code === "TLPS2004");
  assert.ok(categorized?.source?.startsWith("tlps/"), "diagnostic exposes its category");
  assert.ok(categorized?.relatedInformation?.length, "diagnostic links to the struct declaration");
  const fix = new vscode.WorkspaceEdit();
  fix.replace(
    validationDocument.uri,
    new vscode.Range(new vscode.Position(1, 16), new vscode.Position(1, 17)),
    "x",
  );
  assert.equal(await vscode.workspace.applyEdit(fix), true);
  await waitForDiagnostic(false);
  await vscode.commands.executeCommand("tlps.validate");
  assert.equal(vscode.languages.getDiagnostics(validationDocument.uri).length, 0);

  const quickFixCases = [
    {
      code: "TLPS6004",
      content: "struct Point { x: int32 }\nconst point = Point{}",
    },
    {
      code: "TLPS2004",
      content: "struct Point { x: int32 = 0 }\nconst point = Point{extra = 1}",
    },
    {
      code: "TLPS6009",
      content: "type Numbers = map<number>\ntype Strings = map<string>\n" +
        "type Value = Numbers | Strings\nconst value: Value = { count: 1 }",
    },
    {
      code: "TLPS4002",
      content: "const point = Missing{x = 1}",
    },
    {
      code: "TLPS4004",
      content: "default selected\nconst other = 1\nconst selected = 2",
    },
    {
      code: "TLPS3001",
      content: "const value = 1\nconst value = 2",
    },
  ] as const;
  for (const item of quickFixCases) {
    const quickFixDocument = await vscode.workspace.openTextDocument({
      language: "tlps",
      content: item.content,
    });
    await vscode.window.showTextDocument(quickFixDocument);
    await vscode.commands.executeCommand("tlps.validate");
    const diagnosticDeadline = Date.now() + 5_000;
    let diagnostic: vscode.Diagnostic | undefined;
    while (Date.now() < diagnosticDeadline) {
      diagnostic = vscode.languages.getDiagnostics(quickFixDocument.uri)
        .find((candidate) => candidate.code === item.code);
      if (diagnostic) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.ok(diagnostic, `engine reports ${item.code} for quick-fix input`);
    const fixes = await vscode.commands.executeCommand<vscode.CodeAction[]>(
      "vscode.executeCodeActionProvider",
      quickFixDocument.uri,
      diagnostic.range,
    );
    assert.ok(fixes?.[0]?.edit, `${item.code} exposes an applicable quick fix`);
    assert.equal(await vscode.workspace.applyEdit(fixes[0].edit!), true);
    await vscode.commands.executeCommand("tlps.validate");
    const fixedDeadline = Date.now() + 5_000;
    while (Date.now() < fixedDeadline) {
      if (!vscode.languages.getDiagnostics(quickFixDocument.uri)
        .some((candidate) => candidate.code === item.code)) break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.ok(
      !vscode.languages.getDiagnostics(quickFixDocument.uri).some((candidate) => candidate.code === item.code),
      `${item.code} quick fix reparses cleanly with the engine`,
    );
  }
}
