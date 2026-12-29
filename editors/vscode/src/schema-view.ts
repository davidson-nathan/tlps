import * as vscode from "vscode";
import { parse } from "./syntax";
import type { DocumentAnalysis } from "./analysis";
import type { SchemaType } from "./schema";

export class SchemaTreeItem extends vscode.TreeItem {
  constructor(
    label: string,
    public readonly canonical: string,
    collapsibleState: vscode.TreeItemCollapsibleState,
    public readonly revealName?: string,
    public readonly parent?: SchemaTreeItem,
  ) {
    super(label, collapsibleState);
    this.id = parent ? `${parent.id}/${label}` : `type/${revealName ?? label}`;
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
  private filter?: string;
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
    return (schema?.types ?? []).filter((type) => Boolean(type.name) && type.kind !== "builtin" && (!this.filter || type.kind === this.filter)).map((type) => typeItem(type));
  }

  getParent(item: SchemaTreeItem): SchemaTreeItem | undefined { return item.parent; }

  async expandAll(view: vscode.TreeView<SchemaTreeItem>): Promise<void> {
    for (const item of this.getChildren()) {
      if (item.collapsibleState !== vscode.TreeItemCollapsibleState.None) {
        await view.reveal(item, { expand: 1, select: false, focus: false });
      }
    }
  }

  setFilter(kind?: string): void {
    this.filter = kind;
    this.refresh();
  }

  async revealType(name: string): Promise<void> {
    const document = this.editor?.document;
    if (!document) return;
    const node = parse(document.getText()).root.children.find((item) =>
      ["struct-declaration", "enum-declaration", "type-declaration"].includes(item.kind) &&
      item.children[1]?.token?.text === name);
    if (!node) return;
    const editor = await vscode.window.showTextDocument(document, { preview: true });
    const position = document.positionAt(node.children[1].span.start);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
  }

  refresh(): void {
    this.emitter.fire(undefined);
  }

  async reveal(item: SchemaTreeItem): Promise<void> {
    const document = this.editor?.document;
    if (!document || document.languageId !== "tlps" || !item.revealName) return;
    const tree = parse(document.getText());
    const typeName = item.parent?.revealName ?? item.revealName;
    const declaration = tree.root.children.find((node) => node.children[1]?.token?.text === typeName);
    const member = item.parent && declaration?.children.find((node) =>
      (node.kind === "struct-field" || node.kind === "enum-member") &&
      node.children[0]?.token?.text === item.revealName);
    const target = member?.children[0] ?? declaration?.children[1];
    if (!target) return;
    const editor = await vscode.window.showTextDocument(document, { preview: true });
    const position = document.positionAt(target.span.start);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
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
      return type.fields.map((field) => {
        const child = new SchemaTreeItem(
        `${field.name}: ${field.type}${field.hasDefault ? " (default)" : field.optional ? " (optional)" : ""}`,
        field.type,
        vscode.TreeItemCollapsibleState.None,
        field.name, item,
        );
        child.tooltip = `${field.type} · ${field.required ? "Required" : field.optional ? "Optional" : "Defaulted"}${field.defaultValue !== undefined ? ` · Default: ${field.defaultValue}` : ""}`;
        return child;
      });
    }
    if (type.kind === "enum") {
      return type.members.map((member) => new SchemaTreeItem(
        member.literal !== undefined ? `${member.name} = ${member.literal}` : member.value === undefined ? member.name : `${member.name} = ${String(member.value)}`,
        member.name,
        vscode.TreeItemCollapsibleState.None,
        member.name, item,
      ));
    }
    if (type.kind === "union") {
      return type.branches.map((branch, index) => {
        const child = new SchemaTreeItem(
        type.branchLabels[index] ?? branch,
        branch,
        vscode.TreeItemCollapsibleState.None,
        type.branchLabels[index] ?? branch, item,
        );
        if (type.requiresDiscriminator) item.tooltip = `Discriminator: ${type.discriminatorKey ?? "$type"}`;
        return child;
      });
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
