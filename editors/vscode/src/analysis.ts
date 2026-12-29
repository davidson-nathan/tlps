import * as vscode from "vscode";
import { EngineSession, syntaxSizeAllowed, utf8Size } from "./engine";
import { convertDiagnostics, isCurrentVersion } from "./diagnostics";
import { parse } from "./syntax";
import { mergeSchemaSnapshot, schemaSlice, type SchemaOrigin, type SchemaSnapshot } from "./schema";

interface DocumentState {
  version: number;
  timer?: ReturnType<typeof setTimeout>;
  snapshot?: AnalysisSnapshot;
}

export interface AnalysisSnapshot {
  version: number;
  schema?: SchemaSnapshot;
  schemaOrigin?: SchemaOrigin;
  diagnostics: ReturnType<typeof convertDiagnostics>;
}

export class DocumentAnalysis {
  private readonly states = new Map<string, DocumentState>();
  private readonly collection = vscode.languages.createDiagnosticCollection("tlps");
  private readonly subscriptions: vscode.Disposable[];

  constructor(
    private readonly engine: EngineSession,
    private readonly maxDocumentBytes: number,
    private readonly debounceMs = 300,
  ) {
    this.subscriptions = [
      this.collection,
      vscode.workspace.onDidOpenTextDocument((document) => this.schedule(document)),
      vscode.workspace.onDidChangeTextDocument(({ document }) => this.schedule(document)),
      vscode.workspace.onDidCloseTextDocument((document) => this.close(document)),
      engine.onStatus((status) => {
        if (status.state === "ready") {
          for (const document of vscode.workspace.textDocuments) this.schedule(document);
        }
      }),
    ];
    for (const document of vscode.workspace.textDocuments) this.schedule(document);
  }

  async validate(document: vscode.TextDocument, showMessage = false): Promise<void> {
    if (document.languageId !== "tlps") return;
    const key = document.uri.toString();
    const state = this.stateFor(document);
    if (state.timer) clearTimeout(state.timer);
    state.timer = undefined;
    state.version = document.version;
    this.collection.delete(document.uri);
    const size = utf8Size(document.getText());
    if (size > this.maxDocumentBytes) {
      this.collection.set(document.uri, [new vscode.Diagnostic(
        new vscode.Range(document.positionAt(0), document.positionAt(0)),
        `Document is ${size} bytes; TLPS analysis is limited to ${this.maxDocumentBytes} bytes (tlps.engine.maxDocumentBytes).`,
        vscode.DiagnosticSeverity.Information,
      )]);
      const info = this.collection.get(document.uri)?.[0];
      if (info) {
        info.source = "tlps";
        info.code = "TLPS_SIZE_LIMIT";
      }
      state.snapshot = undefined;
      if (showMessage) {
        void vscode.window.showInformationMessage(
          `TLPS validation skipped: document is ${size} bytes, exceeding the ${this.maxDocumentBytes}-byte limit.`,
        );
      }
      return;
    }
    const text = document.getText();
    if (!syntaxSizeAllowed(text)) {
      state.snapshot = undefined;
      return;
    }
    const tree = parse(text);
    const previous = state.snapshot;
    const snapshot = await this.engine.analyze(text, schemaSlice(tree), document.version);
    const current = this.states.get(key);
    if (!current || !isCurrentVersion(current.version, document.version) ||
        !snapshot || !isCurrentVersion(snapshot.version, document.version)) return;
    const diagnosticRecords = convertDiagnostics(document.getText(), snapshot.diagnostics);
    const diagnostics = diagnosticRecords.map((item) => {
      const diagnostic = new vscode.Diagnostic(
        new vscode.Range(document.positionAt(item.range.start), document.positionAt(item.range.end)),
        item.message,
        item.severity === 2 ? vscode.DiagnosticSeverity.Information :
          item.severity === 1 ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error,
      );
      diagnostic.source = `tlps/${item.category.toLowerCase()}`;
      diagnostic.code = item.code;
      diagnostic.relatedInformation = item.related.length > 0 ? item.related.map((related) =>
        new vscode.DiagnosticRelatedInformation(
          new vscode.Location(
            document.uri,
            new vscode.Range(document.positionAt(related.range.start), document.positionAt(related.range.end)),
          ),
          related.message,
        )) : undefined;
      return diagnostic;
    });
    const freshSchema = snapshot.schema as SchemaSnapshot | undefined;
    current.snapshot = {
      version: document.version,
      ...mergeSchemaSnapshot(
        previous,
        freshSchema,
        snapshot.schemaOrigin,
      ),
      diagnostics: diagnosticRecords,
    };
    this.collection.set(document.uri, diagnostics);
    if (showMessage && diagnostics.length === 0) {
      void vscode.window.showInformationMessage("TLPS validation passed.");
    }
  }

  snapshot(document: vscode.TextDocument): AnalysisSnapshot | undefined {
    const snapshot = this.states.get(document.uri.toString())?.snapshot;
    return snapshot && isCurrentVersion(snapshot.version, document.version) ? snapshot : undefined;
  }

  dispose(): void {
    for (const state of this.states.values()) {
      if (state.timer) clearTimeout(state.timer);
    }
    this.states.clear();
    for (const subscription of this.subscriptions.splice(0)) subscription.dispose();
  }

  private schedule(document: vscode.TextDocument): void {
    if (document.languageId !== "tlps") return;
    const state = this.stateFor(document);
    if (state.timer) clearTimeout(state.timer);
    state.version = document.version;
    state.timer = undefined;
    this.collection.delete(document.uri);
    state.timer = setTimeout(() => {
      state.timer = undefined;
      void this.validate(document);
    }, this.debounceMs);
  }

  private close(document: vscode.TextDocument): void {
    const key = document.uri.toString();
    const state = this.states.get(key);
    if (state?.timer) clearTimeout(state.timer);
    this.states.delete(key);
    this.collection.delete(document.uri);
  }

  private stateFor(document: vscode.TextDocument): DocumentState {
    const key = document.uri.toString();
    let state = this.states.get(key);
    if (!state) {
      state = { version: document.version };
      this.states.set(key, state);
    }
    return state;
  }
}
