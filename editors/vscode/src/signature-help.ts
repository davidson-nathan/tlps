import * as vscode from "vscode";
import type { DocumentAnalysis } from "./analysis";
import type { SchemaSnapshot, SchemaType } from "./schema";
import { parse, type SyntaxNode, type SyntaxTree } from "./syntax";
import { syntaxSizeAllowed } from "./engine";

export class TlpsSignatureHelpProvider implements vscode.SignatureHelpProvider {
  constructor(private readonly analysis?: DocumentAnalysis) {}

  provideSignatureHelp(document: vscode.TextDocument, position: vscode.Position): vscode.SignatureHelp | undefined {
    const source = document.getText();
    if (!syntaxSizeAllowed(source)) return undefined;
    const tree = parse(source);
    const data = signatureHelpData(tree, this.analysis?.snapshot(document)?.schema, document.offsetAt(position));
    if (!data) return undefined;
    const help = new vscode.SignatureHelp();
    const signature = new vscode.SignatureInformation(data.label, data.documentation);
    signature.parameters = data.parameters.map((parameter) =>
      new vscode.ParameterInformation(parameter.label, parameter.documentation));
    help.signatures = [signature];
    help.activeSignature = 0;
    help.activeParameter = data.activeParameter;
    return help;
  }
}

export interface SignatureHelpData {
  label: string;
  documentation: string;
  parameters: Array<{ label: string; documentation: string }>;
  activeParameter: number;
}

export function signatureHelpData(
  tree: SyntaxTree,
  schema: SchemaSnapshot | undefined,
  offset: number,
): SignatureHelpData | undefined {
  const instantiation = enclosingInstantiation(tree.root, offset);
  if (!instantiation) return undefined;
  const name = instantiation.children.find((child) => child.token?.kind === "IDENT")?.token?.text;
  const type = schema?.types.find((item) => item.kind === "struct" && item.name === name);
  if (!type) return undefined;
  const parameters = type.fields.map((field) => ({
    label: field.name,
    documentation: `${field.type}; ${field.required ? "required" : field.optional ? "optional" : "not required"}${field.hasDefault ? "; has a default" : ""}`,
  }));
  const entries = instantiation.children.filter((child) => child.kind === "struct-entry");
  const current = entries.find((entry) => entry.span.start <= offset && offset <= entry.span.end);
  let activeParameter = current ? fieldIndex(type, current) : -1;
  if (activeParameter < 0) {
    const used = new Set(entries.filter((entry) => entry.span.end <= offset)
      .map((entry) => fieldIndex(type, entry)).filter((index) => index >= 0));
    activeParameter = type.fields.findIndex((_field, index) => !used.has(index));
  }
  if (activeParameter < 0) activeParameter = Math.max(0, type.fields.length - 1);
  return {
    label: `${type.name}{${type.fields.map((field) => `${field.name}: ${field.type}`).join(", ")}}`,
    documentation: `Fields of struct \`${type.name}\`.`,
    parameters,
    activeParameter,
  };
}

function enclosingInstantiation(root: SyntaxNode, offset: number): SyntaxNode | undefined {
  let found: SyntaxNode | undefined;
  const visit = (node: SyntaxNode): void => {
    if (node.span.start > offset || node.span.end < offset) return;
    if (node.kind === "struct-value" || node.kind === "forced-instantiation") found = node;
    for (const child of node.children) visit(child);
  };
  visit(root);
  return found;
}

function fieldIndex(type: SchemaType, entry: SyntaxNode): number {
  const token = entry.children[0]?.token ?? entry.children[0]?.children[0]?.token;
  if (!token) return -1;
  let name = token.text;
  if (token.kind === "STRING") {
    try { name = JSON.parse(name); } catch { name = name.slice(1, -1); }
  }
  return type.fields.findIndex((field) => field.name === name);
}
