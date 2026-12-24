import * as vscode from "vscode";
import { parse, type SyntaxNode } from "./syntax";
import { syntaxSizeAllowed } from "./engine";

function childrenOf(node: SyntaxNode, kind: SyntaxNode["kind"]): SyntaxNode[] {
  return node.children.filter((child) => child.kind === kind);
}

function tokenText(node: SyntaxNode | undefined): string | undefined {
  return node?.token?.text;
}

export class TlpsDocumentSymbolProvider implements vscode.DocumentSymbolProvider {
  provideDocumentSymbols(document: vscode.TextDocument): vscode.DocumentSymbol[] {
    const source = document.getText();
    if (!syntaxSizeAllowed(source)) return [];
    const tree = parse(source);
    const symbols: vscode.DocumentSymbol[] = [];
    for (const node of tree.root.children) {
      const symbol = this.declarationSymbol(document, node);
      if (symbol) symbols.push(symbol);
    }
    return symbols;
  }

  private declarationSymbol(
    document: vscode.TextDocument,
    node: SyntaxNode,
  ): vscode.DocumentSymbol | undefined {
    const name = tokenText(node.children[1]);
    if (!name) return undefined;
    const kind = node.kind === "struct-declaration" ? vscode.SymbolKind.Struct :
      node.kind === "type-declaration" ? vscode.SymbolKind.TypeParameter :
        node.kind === "enum-declaration" ? vscode.SymbolKind.Enum :
          node.kind === "const-declaration" ? vscode.SymbolKind.Constant : undefined;
    if (kind === undefined) return undefined;
    const symbol = this.makeSymbol(document, name, kind, node, node.children[1].span);
    if (node.kind === "struct-declaration") {
      symbol.children = childrenOf(node, "struct-field").flatMap((field) => {
        const fieldName = tokenText(field.children[0]);
        return fieldName
          ? [this.makeSymbol(document, fieldName, vscode.SymbolKind.Field, field, field.children[0].span)]
          : [];
      });
    } else if (node.kind === "enum-declaration") {
      symbol.children = childrenOf(node, "enum-member").flatMap((member) => {
        const memberName = tokenText(member.children[0]);
        return memberName
          ? [this.makeSymbol(document, memberName, vscode.SymbolKind.EnumMember, member, member.children[0].span)]
          : [];
      });
    } else if (node.kind === "const-declaration") {
      const value = node.children.find((child) =>
        child.kind === "object-value" || child.kind === "array-value" ||
        child.kind === "struct-value" || child.kind === "forced-instantiation");
      if (value?.kind === "object-value") symbol.children = this.objectSymbols(document, value);
    }
    return symbol;
  }

  private objectSymbols(document: vscode.TextDocument, node: SyntaxNode): vscode.DocumentSymbol[] {
    return childrenOf(node, "object-entry").flatMap((entry) => {
      const key = entry.children[0];
      const name = key.token?.text ?? key.children[0]?.token?.text;
      if (!name) return [];
      const displayName = unquote(name);
      const value = entry.children.find((child) =>
        child.kind === "object-value" || child.kind === "array-value" ||
        child.kind === "struct-value" || child.kind === "forced-instantiation");
      const symbol = this.makeSymbol(document, displayName, vscode.SymbolKind.Property, entry, key.span);
      if (value?.kind === "object-value") symbol.children = this.objectSymbols(document, value);
      return [symbol];
    });
  }

  private makeSymbol(
    document: vscode.TextDocument,
    name: string,
    kind: vscode.SymbolKind,
    node: SyntaxNode,
    selection: { start: number; end: number },
  ): vscode.DocumentSymbol {
    return new vscode.DocumentSymbol(
      name,
      "",
      kind,
      new vscode.Range(document.positionAt(node.span.start), document.positionAt(node.span.end)),
      new vscode.Range(document.positionAt(selection.start), document.positionAt(selection.end)),
    );
  }
}

function unquote(value: string): string {
  if (!value.startsWith('"')) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value.slice(1, -1);
  }
}

export class TlpsFoldingRangeProvider implements vscode.FoldingRangeProvider {
  provideFoldingRanges(document: vscode.TextDocument): vscode.FoldingRange[] {
    const source = document.getText();
    if (!syntaxSizeAllowed(source)) return [];
    const tree = parse(source);
    const ranges: vscode.FoldingRange[] = [];
    const add = (start: number, end: number, kind?: vscode.FoldingRangeKind) => {
      const startLine = document.positionAt(start).line;
      const endLine = document.positionAt(Math.max(start, end - 1)).line;
      if (endLine > startLine) ranges.push(new vscode.FoldingRange(startLine, endLine, kind));
    };
    for (const token of tree.tokens) {
      if (token.kind === "BLOCK_COMMENT") add(token.span.start, token.span.end, vscode.FoldingRangeKind.Comment);
    }
    const visit = (node: SyntaxNode): void => {
      if (["const-declaration", "struct-declaration", "type-declaration", "enum-declaration",
        "default-declaration", "array-value", "object-value", "struct-value",
        "forced-instantiation"].includes(node.kind)) {
        add(node.span.start, node.span.end);
      }
      node.children.forEach(visit);
    };
    visit(tree.root);
    const unique = new Map<string, vscode.FoldingRange>();
    for (const item of ranges) unique.set(`${item.start}:${item.end}:${item.kind ?? ""}`, item);
    return [...unique.values()].sort((a, b) => a.start - b.start || b.end - a.end);
  }
}

export class TlpsSelectionRangeProvider implements vscode.SelectionRangeProvider {
  provideSelectionRanges(
    document: vscode.TextDocument,
    positions: readonly vscode.Position[],
  ): vscode.SelectionRange[] {
    const source = document.getText();
    if (!syntaxSizeAllowed(source)) return positions.map((position) =>
      new vscode.SelectionRange(new vscode.Range(position, position)));
    const tree = parse(source);
    return positions.map((position) => {
      const offset = document.offsetAt(position);
      const containing: SyntaxNode[] = [];
      const visit = (node: SyntaxNode): void => {
        if (node.span.start <= offset && offset <= node.span.end && node.span.end > node.span.start) {
          containing.push(node);
          node.children.forEach(visit);
        }
      };
      visit(tree.root);
      let range: vscode.SelectionRange | undefined;
      for (const node of containing) {
        range = new vscode.SelectionRange(
          new vscode.Range(document.positionAt(node.span.start), document.positionAt(node.span.end)),
          range,
        );
      }
      return range ?? new vscode.SelectionRange(new vscode.Range(position, position));
    });
  }
}
