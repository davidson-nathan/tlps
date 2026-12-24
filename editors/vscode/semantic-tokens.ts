import * as vscode from "vscode";
import { parse, type SyntaxNode } from "./syntax";
import { syntaxSizeAllowed } from "./engine";

export const tlpsSemanticTokenTypes = [
  "variable", "property", "struct", "type", "enum", "enumMember",
] as const;

export const tlpsSemanticTokenModifiers = ["declaration", "readonly"] as const;

export const tlpsSemanticTokenLegend = new vscode.SemanticTokensLegend(
  [...tlpsSemanticTokenTypes],
  [...tlpsSemanticTokenModifiers],
);

interface ClassifiedToken {
  start: number;
  length: number;
  type: number;
  modifiers: number;
}

export class TlpsSemanticTokensProvider implements vscode.DocumentSemanticTokensProvider {
  provideDocumentSemanticTokens(document: vscode.TextDocument): vscode.SemanticTokens {
    const builder = new vscode.SemanticTokensBuilder(tlpsSemanticTokenLegend);
    const source = document.getText();
    if (!syntaxSizeAllowed(source)) return builder.build();
    const classifications: ClassifiedToken[] = [];
    const classify = (node: SyntaxNode, token: SyntaxNode | undefined, type: string, modifiers = 0) => {
      if (!token?.token || token.span.end <= token.span.start) return;
      classifications.push({
        start: token.span.start,
        length: token.span.end - token.span.start,
        type: tlpsSemanticTokenTypes.indexOf(type as typeof tlpsSemanticTokenTypes[number]),
        modifiers,
      });
    };
    const visit = (node: SyntaxNode): void => {
      switch (node.kind) {
        case "const-declaration":
          classify(node, node.children[1], "variable", 1 | 2);
          break;
        case "struct-declaration":
          classify(node, node.children[1], "struct", 1);
          break;
        case "struct-field":
          classify(node, node.children[0], "property", 1);
          break;
        case "type-declaration":
          classify(node, node.children[1], "type", 1);
          break;
        case "enum-declaration":
          classify(node, node.children[1], "enum", 1);
          classify(node, node.children[3], "type");
          break;
        case "enum-member":
          classify(node, node.children[0], "enumMember", 1);
          break;
        case "type-name":
        case "type-constructor":
          classify(node, node.kind === "type-name" ? node.children[0] : node.children[0], "type");
          break;
        case "reference":
          classify(node, node.children[0], "variable");
          break;
        case "object-entry":
          classifyObjectKey(node, classifications);
          break;
      }
      node.children.forEach(visit);
    };
    visit(parse(source).root);
    classifications.sort((a, b) => a.start - b.start || a.length - b.length);
    for (const item of classifications) {
      const start = document.positionAt(item.start);
      const end = document.positionAt(item.start + item.length);
      if (start.line === end.line) builder.push(start.line, start.character, end.character - start.character, item.type, item.modifiers);
    }
    return builder.build();
  }
}

function classifyObjectKey(node: SyntaxNode, classifications: ClassifiedToken[]): void {
  const key = node.children[0]?.token ? node.children[0] : node.children[0]?.children[0];
  if (!key?.token || key.span.end <= key.span.start) return;
  const quoted = key.token.kind === "STRING" && key.token.text.length >= 2;
  classifications.push({
    start: key.span.start + (quoted ? 1 : 0),
    length: key.span.end - key.span.start - (quoted ? 2 : 0),
    type: tlpsSemanticTokenTypes.indexOf("property"),
    modifiers: 0,
  });
}
