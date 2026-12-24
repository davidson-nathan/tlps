import * as vscode from "vscode";
import type { DocumentAnalysis } from "./analysis";
import type { SchemaType } from "./schema";

export class SchemaTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    public readonly canonical: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly revealName?: string,
  ) {
    super(label, collapsibleState);
    this.command = revealName
      ? { command: "tlps.schema.reveal", title: "Reveal Schema Declaration", arguments: [this] }
      : undefined;
    this.contextValue = revealName ? "tlpsSchemaType" : "tlpsSchemaDetail";
  }
}

export class SchemaViewProvider implements vscode.TreeDataProvider<SchemaTreeItem>, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<SchemaTreeItem | undefined>();
  readonly onDidChangeTreeData = this.emitter.event;
  private editor: vscode.TextEditor | undefined;
  private readonly subscriptions: vscode.Disposable[];
  private refreshTimer?: ReturnType<typeof setTimeout>;

  constructor(private readonly analysis: DocumentAnalysis) {
    this.editor = vscode.window.activeTextEditor;
    this.subscriptions = [
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        this.editor = editor;
        this.refresh();
        this.refreshWhenReady();
      }),
      vscode.workspace.onDidChangeTextDocument(({ document }) => {
        if (document === this.editor?.document) {
          this.refresh();
          this.refreshWhenReady();
        }
      }),
    ];
    this.refreshWhenReady();
  }

  getTreeItem(item: SchemaTreeItem): vscode.TreeItem {
    return item;
  }

  getChildren(item?: SchemaTreeItem): SchemaTreeItem[] {
    if (item) return this.childrenOf(item);
    const document = this.editor?.document;
    const schema = document?.languageId === "tlps" ? this.analysis.snapshot(document)?.schema : undefined;
    return (schema?.types ?? []).map((type) => typeItem(type));
  }

  refresh(): void {
    this.emitter.fire(undefined);
  }

  async reveal(item: SchemaTreeItem): Promise<void> {
    const document = this.editor?.document;
    if (!document || document.languageId !== "tlps" || !item.revealName) return;
    const offset = document.getText().indexOf(item.revealName);
    if (offset < 0) return;
    const locations = await vscode.commands.executeCommand<vscode.Location[]>(
      "vscode.executeDefinitionProvider",
      document.uri,
      document.positionAt(offset),
    );
    const target = locations?.[0] ?? new vscode.Location(document.uri, document.positionAt(offset));
    const editor = await vscode.window.showTextDocument(target.uri, { preview: true });
    editor.selection = new vscode.Selection(target.range.start, target.range.end);
    editor.revealRange(target.range, vscode.TextEditorRevealType.InCenter);
  }

  dispose(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    for (const subscription of this.subscriptions) subscription.dispose();
    this.emitter.dispose();
  }

  private childrenOf(item: SchemaTreeItem): SchemaTreeItem[] {
    const document = this.editor?.document;
    const schema = document?.languageId === "tlps" ? this.analysis.snapshot(document)?.schema : undefined;
    const type = schema?.types.find((candidate) => candidate.name === item.revealName);
    if (!type) return [];
    if (type.kind === "struct") {
      return type.fields.map((field) => new SchemaTreeItem(
        `${field.name}: ${field.type}${field.hasDefault ? " (default)" : field.optional ? " (optional)" : ""}`,
        field.type,
        vscode.TreeItemCollapsibleState.None,
        field.name,
      ));
    }
    if (type.kind === "enum") {
      return type.members.map((member) => new SchemaTreeItem(
        member.value === undefined ? member.name : `${member.name} = ${String(member.value)}`,
        member.name,
        vscode.TreeItemCollapsibleState.None,
        member.name,
      ));
    }
    if (type.kind === "union") {
      return type.branches.map((branch, index) => new SchemaTreeItem(
        type.branchLabels[index] ?? branch,
        branch,
        vscode.TreeItemCollapsibleState.None,
        type.branchLabels[index] ?? branch,
      ));
    }
    return [];
  }

  private refreshWhenReady(): void {
    if (this.refreshTimer) clearTimeout(this.refreshTimer);
    const document = this.editor?.document;
    if (!document || document.languageId !== "tlps") return;
    const deadline = Date.now() + 5_000;
    const check = (): void => {
      const snapshot = this.analysis.snapshot(document);
      if (snapshot?.version === document.version) {
        this.refresh();
        this.refreshTimer = undefined;
      } else if (Date.now() < deadline) {
        this.refreshTimer = setTimeout(check, 100);
      } else {
        this.refreshTimer = undefined;
      }
    };
    this.refreshTimer = setTimeout(check, 100);
  }
}

function typeItem(type: SchemaType): SchemaTreeItem {
  const details = type.kind === "struct" ? type.fields.length
    : type.kind === "enum" ? type.members.length
      : type.kind === "union" ? type.branches.length : 0;
  const collapsible = details > 0
    ? vscode.TreeItemCollapsibleState.Collapsed
    : vscode.TreeItemCollapsibleState.None;
  return new SchemaTreeItem(`${type.name}: ${type.label}`, type.label, collapsible, type.name);
}

export async function copyCanonical(
  item: SchemaTreeItem | undefined,
  analysis: DocumentAnalysis,
): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const selected = item?.canonical || editor?.document.getText(editor.selection);
  const schema = editor?.document.languageId === "tlps"
    ? analysis.snapshot(editor.document)?.schema
    : undefined;
  const canonical = item?.canonical ??
    schema?.types.find((type) => type.name === selected || type.label === selected)?.label;
  if (!canonical) {
    void vscode.window.showInformationMessage("Select a schema type or choose it in the Schema Explorer.");
    return;
  }
  await vscode.env.clipboard.writeText(canonical);
  void vscode.window.showInformationMessage(`Copied canonical schema: ${canonical}`);
}
