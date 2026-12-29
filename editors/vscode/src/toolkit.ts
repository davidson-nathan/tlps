import * as vscode from "vscode";
import { randomUUID } from "node:crypto";
import { TlpsCli } from "./cli-client";
import { QueryPanel } from "./query-panel";
import { addField, compareCanonical, deleteEntry, mergeDocuments, replaceValue, valueTargets } from "./document-tools";
import { parse } from "./syntax";
import { lex } from "./lexer";
import { registerQuickFixCommands } from "./quick-fixes";
import type { EngineSession } from "./engine";
import type { DocumentAnalysis } from "./analysis";
import type { SchemaViewProvider } from "./schema-view";

const scheme = "tlps-preview";

class PreviewStore implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly contents = new Map<string, string>();
  provideTextDocumentContent(uri: vscode.Uri): string { return this.contents.get(uri.toString()) ?? ""; }
  uri(text: string, name: string): vscode.Uri {
    const uri = vscode.Uri.from({ scheme, path: `/${randomUUID()}/${name}` });
    this.contents.set(uri.toString(), text);
    return uri;
  }
  dispose(): void { this.contents.clear(); }
}

export function installToolkit(context: vscode.ExtensionContext, engine: EngineSession, analysis: DocumentAnalysis,
  schemaView: SchemaViewProvider, schemaTree: vscode.TreeView<import("./schema-view").SchemaTreeItem>): void {
  const previews = new PreviewStore();
  const cli = new TlpsCli(() => {
    const config = vscode.workspace.getConfiguration("tlps");
    return {
      executable: config.get<string>("cli.path", ""),
      timeoutMs: config.get<number>("cli.timeoutMs", 10000),
      maxOutputBytes: config.get<number>("cli.maxOutputBytes", 8388608),
      workspacePaths: (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file").map((f) => f.uri.fsPath),
      trusted: vscode.workspace.isTrusted,
    };
  });
  const preview = async (text: string, language: string): Promise<void> => {
    const uri = previews.uri(text, `preview.${language === "plaintext" ? "txt" : language}`);
    const doc = await vscode.workspace.openTextDocument(uri);
    const selected = await vscode.languages.setTextDocumentLanguage(doc, language);
    await vscode.window.showTextDocument(selected, { viewColumn: vscode.ViewColumn.Beside, preview: true });
  };
  const save = async (text: string, extension: string): Promise<void> => {
    const uri = await vscode.window.showSaveDialog({ filters: { [extension.toUpperCase()]: [extension] },
      saveLabel: "Export" });
    if (uri) await vscode.workspace.fs.writeFile(uri, Buffer.from(text, "utf8"));
  };
  const panel = new QueryPanel(cli, context.workspaceState, preview, save);
  const current = (uri?: vscode.Uri): Promise<vscode.TextDocument> => {
    if (uri) return Promise.resolve(vscode.workspace.openTextDocument(uri));
    const doc = vscode.window.activeTextEditor?.document;
    if (!doc || doc.languageId !== "tlps") throw new Error("Open a TLPS document first.");
    return Promise.resolve(doc);
  };
  const canonical = async (source: string): Promise<string> => {
    const snapshot = await engine.analyze(source, "", 0, true);
    if (snapshot?.canonical === undefined) {
      throw new Error("Canonical output requires a valid document within the engine size limit. Check diagnostics and engine status.");
    }
    return snapshot.canonical;
  };
  const validate = async (source: string): Promise<void> => {
    const snapshot = await engine.analyze(source);
    if (!snapshot || snapshot.schemaOrigin !== "document" || snapshot.diagnostics.length) {
      throw new Error("The proposed document does not validate. No changes were applied.");
    }
  };
  const reviewEdit = async (doc: vscode.TextDocument, version: number, text: string, title: string): Promise<void> => {
    if (doc.version !== version) throw new Error("The document changed. Run the command again.");
    await validate(text);
    const proposed = previews.uri(text, "proposed.tlps");
    await vscode.commands.executeCommand("vscode.diff", doc.uri, proposed, title);
    const answer = await vscode.window.showInformationMessage("Apply the reviewed TLPS changes?", { modal: true }, "Apply");
    if (answer !== "Apply") return;
    if (doc.version !== version) throw new Error("The document changed. Run the command again.");
    const edit = new vscode.WorkspaceEdit();
    edit.replace(doc.uri, new vscode.Range(doc.positionAt(0), doc.positionAt(doc.getText().length)), text);
    if (!await vscode.workspace.applyEdit(edit)) throw new Error("VS Code could not apply the edit.");
  };
  const selectValue = async (doc: vscode.TextDocument, rootOnly = false) => {
    const targets = valueTargets(doc.getText()).filter((t) => !rootOnly || !t.parent);
    const choice = await vscode.window.showQuickPick(targets.map((target) => ({ label: target.label, target })),
      { placeHolder: "Select a TLPS value" });
    return choice?.target;
  };
  const queryValue = async (doc: vscode.TextDocument, name?: string, useDefault = false, exportFile = false): Promise<void> => {
    const text = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification,
      title: "Preparing TLPS JSON", cancellable: true }, async (_progress, token) => {
      const controller = new AbortController();
      const subscription = token.onCancellationRequested(() => controller.abort());
      try { return await cli.query(doc.getText(), ".", { name, default: useDefault }, "json", controller.signal); }
      finally { subscription.dispose(); }
    });
    if (exportFile) await save(text, "json");
    else await preview(text, "json");
  };
  const otherDocument = async (): Promise<vscode.TextDocument | undefined> => {
    const files = await vscode.window.showOpenDialog({ canSelectMany: false, filters: { TLPS: ["tlps"] },
      openLabel: "Select TLPS document" });
    return files?.[0] ? vscode.workspace.openTextDocument(files[0]) : undefined;
  };
  const register = (id: string, fn: (...args: any[]) => Promise<unknown> | unknown): void => {
    context.subscriptions.push(vscode.commands.registerCommand(`tlps.${id}`, async (...args: any[]) => {
      try { return await fn(...args); }
      catch (error) { void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error)); }
    }));
  };
  context.subscriptions.push(previews, panel, vscode.workspace.registerTextDocumentContentProvider(scheme, previews));
  register("query", async (uri?: vscode.Uri, name?: string) => {
    const doc = await current(uri);
    panel.open(doc, name ? `.${name}` : ".");
  });
  register("previewJson", async (uri?: vscode.Uri, name?: string) => queryValue(await current(uri), name));
  register("exportJson", async () => queryValue(await current(), undefined, false, true));
  register("copyJson", async (uri?: vscode.Uri, name?: string) => {
    const doc = await current(uri);
    const text = await cli.query(doc.getText(), ".", { name });
    await vscode.env.clipboard.writeText(text);
    void vscode.window.showInformationMessage("TLPS JSON copied to the clipboard.");
  });
  register("previewDefault", async () => queryValue(await current(), undefined, true));
  register("previewNamed", async (uri?: vscode.Uri, name?: string) => {
    const doc = await current(uri);
    const selected = name ?? (await selectValue(doc, true))?.label;
    if (selected) await queryValue(doc, selected);
  });
  register("canonicalPreview", async () => preview(await canonical((await current()).getText()), "tlps"));
  register("formatCanonical", async () => {
    const doc = await current();
    const version = doc.version;
    const source = doc.getText();
    const result = await canonical(source);
    if (result === source) { void vscode.window.showInformationMessage("The document is already canonical."); return; }
    if (lex(source).some((token) => token.kind === "LINE_COMMENT" || token.kind === "BLOCK_COMMENT") && await vscode.window.showWarningMessage(
      "Canonical formatting removes comments. Continue?", { modal: true }, "Format") !== "Format") return;
    await reviewEdit(doc, version, result, "TLPS Canonical Formatting");
  });
  register("inspect", async () => {
    const doc = await current();
    const snapshot = await engine.analyze(doc.getText());
    if (!snapshot) throw new Error("The TLPS engine is unavailable or the document exceeds its size limit.");
    const counts: Record<string, number> = {};
    for (const decl of snapshot.declarations) {
      const kind = ({ 1: "Constants", 2: "Structs", 3: "Type aliases", 4: "Enums", 5: "Default selectors" } as Record<string, string>)[String(decl.kind)] ?? String(decl.kind);
      counts[kind] = (counts[kind] ?? 0) + 1;
    }
    const lines = ["TLPS Document Inspector", "", `Document: ${doc.fileName}`,
      `Size: ${Buffer.byteLength(doc.getText(), "utf8")} bytes`,
      `Validation: ${snapshot.schemaOrigin === "document" ? "Passed" : "Failed"}`,
      `Diagnostics: ${snapshot.diagnostics.length}`, "", "Declarations",
      ...Object.entries(counts).map(([kind, count]) => `  ${kind}: ${count}`),
      "", `Default: ${parse(doc.getText()).root.children.find((n) => n.kind === "default-declaration")?.children[1]?.token?.text ?? "None"}`,
      `Engine: ${engine.status.message}`, `ABI: ${engine.status.abiVersion ?? "Unavailable"}`,
      `Language contract: ${engine.status.languageContract ?? "Unavailable"}`];
    await preview(lines.join("\n"), "plaintext");
  });
  register("schemaSearch", async () => {
    const doc = await current();
    const types = (analysis.snapshot(doc)?.schema?.types ?? []).filter((type) => type.name && type.kind !== "builtin");
    const pick = await vscode.window.showQuickPick(types.map((type) => ({
      label: type.name, description: type.kind, detail: type.label, type,
    })), { placeHolder: "Search schema types", matchOnDescription: true, matchOnDetail: true });
    if (pick) await schemaView.revealType(pick.type.name);
  });
  register("schemaFilter", async () => {
    const kind = await vscode.window.showQuickPick(["All", "Struct", "Enum", "Union", "Alias"], { placeHolder: "Filter Schema Explorer" });
    if (kind) schemaView.setFilter(kind === "All" ? undefined : kind.toLowerCase());
  });
  register("schemaExpand", async () => schemaView.expandAll(schemaTree));
  registerQuickFixCommands(register, analysis, current, reviewEdit);
  register("setDefault", async (uri?: vscode.Uri, name?: string) => {
    const doc = await current(uri);
    const version = doc.version;
    const selected = name ?? (await selectValue(doc, true))?.label;
    if (!selected) return;
    if (!/^[A-Za-z_]\w*$/.test(selected)) throw new Error("Invalid constant name.");
    const source = doc.getText();
    const existing = parse(source).root.children.find((node) => node.kind === "default-declaration");
    const target = existing?.children[1];
    const result = target ? source.slice(0, target.span.start) + selected + source.slice(target.span.end)
      : source + (source.endsWith("\n") ? "" : "\n") + `default ${selected};\n`;
    await reviewEdit(doc, version, result, "TLPS Default Selection");
  });
  register("cliHelp", async () => preview(await cli.help(), "plaintext"));
  register("engineInfo", async () => {
    const status = engine.status;
    let cliInfo: string;
    try { const info = await cli.info(); cliInfo = `${info.executable}\n${info.version}`; }
    catch (error) { cliInfo = error instanceof Error ? error.message : String(error); }
    await preview(`TLPS Engine\nState: ${status.state}\nABI: ${status.abiVersion ?? "Unavailable"}\nLanguage contract: ${status.languageContract ?? "Unavailable"}\nCanonical format: ${status.canonicalFormat ?? "Unavailable"}\n\nCLI\n${cliInfo}\n`, "plaintext");
  });
  register("compare", async () => {
    const left = await current();
    const right = await otherDocument();
    if (!right) return;
    const a = await canonical(left.getText());
    const b = await canonical(right.getText());
    const changes = compareCanonical(a, b);
    const report = ["TLPS Declaration Comparison", `Left: ${left.fileName}`, `Right: ${right.fileName}`, "",
      ...(changes.length ? changes.flatMap((c) => [`${c.kind.toUpperCase()} ${c.path}`,
        ...(c.before ? [`- ${c.before}`] : []), ...(c.after ? [`+ ${c.after}`] : []), ""]) : ["No declaration changes."])];
    await preview(report.join("\n"), "plaintext");
  });
  register("merge", async () => {
    const left = await current();
    const version = left.version;
    const right = await otherDocument();
    if (!right) return;
    const a = await canonical(left.getText());
    const b = await canonical(right.getText());
    const merged = mergeDocuments(left.getText(), right.getText(), a, b);
    if (merged === left.getText()) { void vscode.window.showInformationMessage("There are no new declarations to merge."); return; }
    await reviewEdit(left, version, merged, "TLPS Merge Preview");
  });
  register("editValue", async () => {
    const doc = await current();
    const version = doc.version;
    const target = await selectValue(doc);
    if (!target) return;
    const operations = ["Set value", ...(["object-value", "struct-value", "forced-instantiation"].includes(target.node.kind) ? ["Add field"] : []),
      ...(target.parent ? ["Delete entry"] : [])];
    const operation = await vscode.window.showQuickPick(operations, { placeHolder: `Edit ${target.label}` });
    if (!operation) return;
    let result: string;
    const source = doc.getText();
    if (operation === "Delete entry") result = deleteEntry(source, target);
    else {
      const name = operation === "Add field" ? await vscode.window.showInputBox({ prompt: "Field name" }) : undefined;
      if (operation === "Add field" && !name) return;
      const value = await vscode.window.showInputBox({ prompt: "TLPS value" });
      if (value === undefined) return;
      result = operation === "Add field" ? addField(source, target, name!, value) : replaceValue(source, target, value);
    }
    await reviewEdit(doc, version, result, "TLPS Value Edit Preview");
  });
  context.subscriptions.push(vscode.languages.registerCodeLensProvider({ language: "tlps" }, new ToolkitCodeLens()));
}

class ToolkitCodeLens implements vscode.CodeLensProvider {
  provideCodeLenses(doc: vscode.TextDocument): vscode.CodeLens[] {
    if (Buffer.byteLength(doc.getText(), "utf8") > 2 * 1024 * 1024) return [];
    const lenses: vscode.CodeLens[] = [];
    for (const node of parse(doc.getText()).root.children) {
      if (node.kind !== "const-declaration" && node.kind !== "default-declaration") continue;
      const name = node.children[1]?.token?.text;
      if (!name) continue;
      const range = new vscode.Range(doc.positionAt(node.span.start), doc.positionAt(node.span.start));
      if (node.kind === "default-declaration") {
        lenses.push(new vscode.CodeLens(range, { title: "Preview Default", command: "tlps.previewDefault" }));
      } else {
        lenses.push(new vscode.CodeLens(range, { title: "Preview JSON", command: "tlps.previewNamed", arguments: [doc.uri, name] }),
          new vscode.CodeLens(range, { title: "Run Query", command: "tlps.query", arguments: [doc.uri, name] }),
          new vscode.CodeLens(range, { title: "Copy JSON", command: "tlps.copyJson", arguments: [doc.uri, name] }),
          new vscode.CodeLens(range, { title: "Set Default", command: "tlps.setDefault", arguments: [doc.uri, name] }));
      }
    }
    return lenses;
  }
}
