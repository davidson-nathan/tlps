import * as vscode from "vscode";
import { EngineSession } from "./engine";
import { installToolkit } from "./toolkit";
import { TlpsWorkspaceSymbols } from "./workspace-symbols";
import { EngineStatusUi } from "./status";
import { DocumentAnalysis } from "./analysis";
import {
  TlpsDocumentSymbolProvider,
  TlpsFoldingRangeProvider,
  TlpsSelectionRangeProvider,
} from "./symbols";
import { TlpsSemanticTokensProvider, tlpsSemanticTokenLegend } from "./semantic-tokens";
import { TlpsDocumentFormattingProvider } from "./format";
import { TlpsCompletionProvider } from "./completions";
import { TlpsHoverProvider } from "./hover";
import { TlpsSignatureHelpProvider } from "./signature-help";
import { TlpsDefinitionProvider, TlpsReferenceProvider, TlpsRenameProvider } from "./navigation";
import { TlpsInlayHintsProvider } from "./inlay-hints";
import { TlpsCodeActionProvider, ValidatedCodeActions } from "./quick-fixes";
import { copyCanonical, SchemaTreeItem, SchemaViewProvider } from "./schema-view";

let engine: EngineSession | undefined;

export function activate(context: vscode.ExtensionContext): { engineSession: () => EngineSession | undefined } {
  const maxDocumentBytes = vscode.workspace
    .getConfiguration("tlps")
    .get<number>("engine.maxDocumentBytes", 131_072);
  engine = new EngineSession(undefined, maxDocumentBytes);
  const status = new EngineStatusUi(engine);
  context.subscriptions.push(status);
  const analysis = new DocumentAnalysis(engine, maxDocumentBytes);
  const workspaceSymbols = new TlpsWorkspaceSymbols();
  context.subscriptions.push(workspaceSymbols, vscode.languages.registerWorkspaceSymbolProvider(workspaceSymbols));
  const schemaView = new SchemaViewProvider(analysis);
  const schemaTree = vscode.window.createTreeView("tlps.schemaExplorer", { treeDataProvider: schemaView, showCollapseAll: true });
  installToolkit(context, engine, analysis, schemaView, schemaTree);
  context.subscriptions.push(
    schemaView,
    schemaTree,
  );
  context.subscriptions.push(
    analysis,
    vscode.languages.registerCodeActionsProvider(
      { language: "tlps" },
      new ValidatedCodeActions(new TlpsCodeActionProvider(analysis), engine),
      { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.SourceFixAll.append("tlps")] },
    ),
    vscode.languages.registerDefinitionProvider({ language: "tlps" }, new TlpsDefinitionProvider()),
    vscode.languages.registerReferenceProvider({ language: "tlps" }, new TlpsReferenceProvider()),
    vscode.languages.registerRenameProvider({ language: "tlps" }, new TlpsRenameProvider()),
    vscode.languages.registerDocumentSymbolProvider({ language: "tlps" }, new TlpsDocumentSymbolProvider()),
    vscode.languages.registerFoldingRangeProvider({ language: "tlps" }, new TlpsFoldingRangeProvider()),
    vscode.languages.registerSelectionRangeProvider({ language: "tlps" }, new TlpsSelectionRangeProvider()),
    vscode.languages.registerDocumentSemanticTokensProvider(
      { language: "tlps" },
      new TlpsSemanticTokensProvider(),
      tlpsSemanticTokenLegend,
    ),
    vscode.languages.registerDocumentFormattingEditProvider(
      { language: "tlps" },
      new TlpsDocumentFormattingProvider(),
    ),
    vscode.languages.registerCompletionItemProvider(
      { language: "tlps" },
      new TlpsCompletionProvider(analysis),
      "{",
      ",",
      ":",
      "|",
      "<",
      "=",
      "\"",
    ),
    vscode.languages.registerHoverProvider(
      { language: "tlps" },
      new TlpsHoverProvider(analysis),
    ),
    vscode.languages.registerSignatureHelpProvider(
      { language: "tlps" },
      new TlpsSignatureHelpProvider(analysis),
      "{",
      ",",
    ),
    vscode.languages.registerInlayHintsProvider(
      { language: "tlps" },
      new TlpsInlayHintsProvider(analysis),
    ),
    vscode.commands.registerCommand("tlps.format", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || editor.document.languageId !== "tlps") {
        void vscode.window.showInformationMessage("Open a TLPS document to format.");
        return;
      }
      const tabSize = typeof editor.options.tabSize === "number" ? editor.options.tabSize : 2;
      const insertSpaces = typeof editor.options.insertSpaces === "boolean" ? editor.options.insertSpaces : true;
      const edits = new TlpsDocumentFormattingProvider().provideDocumentFormattingEdits(
        editor.document, { tabSize, insertSpaces });
      if (edits.length) await editor.edit((builder) => {
        for (const edit of edits) builder.replace(edit.range, edit.newText);
      });
    }),
    vscode.commands.registerCommand("tlps.validate", async () => {
      const document = vscode.window.activeTextEditor?.document;
      if (!document || document.languageId !== "tlps") {
        void vscode.window.showInformationMessage("Open a TLPS document to validate.");
        return;
      }
      if (engine?.status.state !== "ready") {
        void vscode.window.showWarningMessage("The TLPS engine is unavailable. Check TLPS: Show Engine Status.");
        return;
      }
      await analysis.validate(document, true);
    }),
    vscode.commands.registerCommand("tlps.showEngineStatus", () => status.showOutput()),
    vscode.commands.registerCommand("tlps.restartEngine", () => {
      const restarted = engine?.restart() ?? false;
      void vscode.window.showInformationMessage(
        restarted ? "TLPS engine restart requested." : "TLPS engine cannot restart while busy or throttled.",
      );
      return restarted;
    }),
    vscode.commands.registerCommand("tlps.schema.reveal", (item: SchemaTreeItem) => schemaView.reveal(item)),
    vscode.commands.registerCommand("tlps.copyCanonical", (item?: SchemaTreeItem) =>
      copyCanonical(item, analysis)),
    { dispose: () => engine?.dispose() },
  );
  return { engineSession: () => engine };
}

export function deactivate(): void {
  engine?.dispose();
  engine = undefined;
}

export function engineSession(): EngineSession | undefined {
  return engine;
}
