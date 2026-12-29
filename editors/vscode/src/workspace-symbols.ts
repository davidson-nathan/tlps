import * as vscode from "vscode";
import { parse } from "./syntax";
import { syntaxSizeAllowed } from "./engine";

export interface WorkspaceSite {
  name: string;
  container: string;
  kind: "struct" | "enum" | "type" | "constant" | "field" | "member";
  start: number;
  end: number;
  line: number;
  character: number;
}

export function workspaceSites(source: string): WorkspaceSite[] {
  if (!syntaxSizeAllowed(source)) return [];
  const tree = parse(source);
  const result: WorkspaceSite[] = [];
  const lines = [0];
  for (let index = 0; index < source.length; index++) if (source[index] === "\n") lines.push(index + 1);
  const position = (offset: number) => {
    let low = 0, high = lines.length;
    while (low + 1 < high) {
      const middle = (low + high) >>> 1;
      if (lines[middle] <= offset) low = middle; else high = middle;
    }
    return { line: low, character: offset - lines[low] };
  };
  for (const node of tree.root.children) {
    const kind = ({ "struct-declaration": "struct", "enum-declaration": "enum",
      "type-declaration": "type", "const-declaration": "constant" } as const)[node.kind as
      "struct-declaration" | "enum-declaration" | "type-declaration" | "const-declaration"];
    const token = node.children[1]?.token;
    if (!kind || token?.kind !== "IDENT") continue;
    result.push({ name: token.text, container: "", kind, ...token.span, ...position(token.span.start) });
    if (kind !== "struct" && kind !== "enum") continue;
    for (const child of node.children) {
      if (child.kind !== "struct-field" && child.kind !== "enum-member") continue;
      const member = child.children[0]?.token;
      if (member?.kind === "IDENT") result.push({ name: member.text, container: token.text,
        kind: child.kind === "struct-field" ? "field" : "member", ...member.span, ...position(member.span.start) });
    }
  }
  return result;
}

export function symbolScore(name: string, query: string): number | undefined {
  const text = name.toLowerCase();
  const pattern = query.toLowerCase().trim();
  if (!pattern) return 0;
  const index = text.indexOf(pattern);
  if (index >= 0) return index + (text.length - pattern.length) / 100;
  let offset = 0;
  let gaps = 0;
  for (const char of pattern) {
    const next = text.indexOf(char, offset);
    if (next < 0) return undefined;
    gaps += next - offset;
    offset = next + 1;
  }
  return 100 + gaps + text.length / 100;
}

export class TlpsWorkspaceSymbols implements vscode.WorkspaceSymbolProvider, vscode.Disposable {
  private readonly cache = new Map<string, WorkspaceSite[]>();
  private readonly files = new Map<string, vscode.Uri>();
  private readonly subscriptions: vscode.Disposable[];
  private initialized = false;
  private generation = 0;

  constructor() {
    const watcher = vscode.workspace.createFileSystemWatcher("**/*.tlps");
    const invalidate = (uri: vscode.Uri): void => {
      this.generation++;
      this.cache.delete(uri.toString());
    };
    this.subscriptions = [
      watcher,
      watcher.onDidCreate((uri) => { this.files.set(uri.toString(), uri); invalidate(uri); }),
      watcher.onDidChange(invalidate),
      watcher.onDidDelete((uri) => { this.files.delete(uri.toString()); invalidate(uri); }),
      vscode.workspace.onDidChangeTextDocument(({ document }) => invalidate(document.uri)),
      vscode.workspace.onDidCloseTextDocument((document) => invalidate(document.uri)),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        this.initialized = false;
        this.files.clear();
        this.cache.clear();
        this.generation++;
      }),
    ];
  }

  async provideWorkspaceSymbols(query: string, token: vscode.CancellationToken): Promise<vscode.SymbolInformation[]> {
    if (!this.initialized) {
      const generation = this.generation;
      const files = await vscode.workspace.findFiles("**/*.tlps", "**/{node_modules,.git,build,out}/**", 5000, token);
      if (token.isCancellationRequested) return [];
      if (generation === this.generation) {
        this.files.clear();
        for (const uri of files) this.files.set(uri.toString(), uri);
        this.initialized = true;
      } else return [];
    }
    const open = new Map(vscode.workspace.textDocuments.filter((d) => d.languageId === "tlps")
      .map((d) => [d.uri.toString(), d]));
    const files = new Map(this.files);
    for (const [key, doc] of open) files.set(key, doc.uri);
    const found: Array<{ score: number; symbol: vscode.SymbolInformation }> = [];
    const entries = [...files];
    for (let index = 0; index < entries.length; index += 16) {
      if (token.isCancellationRequested) return [];
      await Promise.all(entries.slice(index, index + 16).map(async ([key, uri]) => {
        const document = open.get(key);
        let sites = document ? workspaceSites(document.getText()) : this.cache.get(key);
        if (!sites && !document) {
          const generation = this.generation;
          try {
            const stat = await vscode.workspace.fs.stat(uri);
            if (stat.size > 2 * 1024 * 1024) return;
            const bytes = await vscode.workspace.fs.readFile(uri);
            sites = workspaceSites(Buffer.from(bytes).toString("utf8"));
            if (generation === this.generation) this.cache.set(key, sites);
          } catch { return; }
        }
        for (const site of sites ?? []) {
          const score = symbolScore(site.name, query);
          if (score === undefined) continue;
          const location = new vscode.Location(uri, new vscode.Range(
            new vscode.Position(site.line, site.character), new vscode.Position(site.line, site.character + site.end - site.start)));
          const kinds = { struct: vscode.SymbolKind.Struct, enum: vscode.SymbolKind.Enum,
            type: vscode.SymbolKind.TypeParameter, constant: vscode.SymbolKind.Constant,
            field: vscode.SymbolKind.Field, member: vscode.SymbolKind.EnumMember };
          found.push({ score, symbol: new vscode.SymbolInformation(site.name, kinds[site.kind], site.container, location) });
        }
      }));
    }
    return found.sort((a, b) => a.score - b.score || a.symbol.name.localeCompare(b.symbol.name))
      .slice(0, 200).map((entry) => entry.symbol);
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
    this.cache.clear();
    this.files.clear();
  }
}
