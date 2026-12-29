import * as vscode from "vscode";
import { expectedTypeAt, type SchemaSnapshot } from "./schema";
import { parse, type SyntaxNode } from "./syntax";
import type { DocumentAnalysis } from "./analysis";
import { syntaxSizeAllowed } from "./engine";
import { builtinTypeNames } from "./type-vocabulary";

interface CompletionData {
  label: string;
  detail: string;
  insertText?: string;
  sortText?: string;
  kind: vscode.CompletionItemKind;
}

export class TlpsCompletionProvider implements vscode.CompletionItemProvider {
  constructor(private readonly analysis?: DocumentAnalysis) {}

  provideCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): vscode.CompletionItem[] {
    const source = document.getText();
    if (!syntaxSizeAllowed(source)) return [];
    const offset = document.offsetAt(position);
    const tree = parse(source);
    const schema = this.analysis?.snapshot(document)?.schema;
    return completionData(tree, schema, offset).map((data) => {
      const item = new vscode.CompletionItem(data.label, data.kind);
      item.detail = data.detail;
      if (data.sortText) item.sortText = data.sortText;
      if (data.insertText !== undefined) item.insertText = data.insertText;
      return item;
    });
  }
}

export function completionData(
  tree: ReturnType<typeof parse>,
  schema: SchemaSnapshot | undefined,
  offset: number,
): CompletionData[] {
  if (/\bdefault\s+[A-Za-z_]*$/.test(tree.source.slice(0, offset))) {
    return tree.root.children.filter((node) => node.kind === "const-declaration")
      .map((node) => node.children[1]?.token?.text).filter((name): name is string => Boolean(name))
      .map((name) => ({ label: name, detail: "TLPS constant", kind: vscode.CompletionItemKind.Constant }));
  }
  const declaration = enclosingNode(tree.root, offset, (node) =>
    node.kind === "struct-declaration" || node.kind === "enum-declaration");
  if (declaration && !isTypePosition(tree.source, offset)) {
    const before = tree.source.slice(declaration.span.start, offset);
    if (before.includes("{") && /(?:\{|;|\n)\s*[A-Za-z_]*$/.test(before)) {
      return declaration.kind === "struct-declaration"
        ? [{ label: "field", detail: "Declare a struct field", insertText: "field: string", kind: vscode.CompletionItemKind.Field }]
        : [{ label: "Member", detail: "Declare an enum member", insertText: 'Member = "value"', kind: vscode.CompletionItemKind.EnumMember }];
    }
  }
  const structValue = enclosingNode(tree.root, offset, (node) =>
    node.kind === "struct-value" || node.kind === "forced-instantiation");
  if (structValue) return structFields(structValue, schema);

  const expected = expectedTypeAt(tree, schema, offset) ?? declaredTypeAt(tree.root, offset, schema);
  const type = schema?.types.find((item) => item.name === expected || item.label === expected);
  if (type?.kind === "enum") {
    return type.members.map((member) => ({
      label: member.name,
      detail: `${type.name} enum member`,
      kind: vscode.CompletionItemKind.EnumMember,
    }));
  }

  if (isTypePosition(tree.source, offset)) {
    const names = new Set<string>(builtinTypeNames);
    for (const item of schema?.types ?? []) names.add(item.name);
    return [...names].sort().map((name) => ({
      label: name,
      detail: "TLPS type",
      kind: vscode.CompletionItemKind.Class,
    }));
  }
  return [];
}

function structFields(node: SyntaxNode, schema: SchemaSnapshot | undefined): CompletionData[] {
  const name = node.children.find((child) => child.token?.kind === "IDENT")?.token?.text;
  const type = schema?.types.find((item) => item.kind === "struct" && item.name === name);
  if (!type) return [];
  const used = new Set<string>();
  for (const entry of node.children.filter((child) => child.kind === "struct-entry")) {
    const key = entry.children[0]?.token?.text ?? entry.children[0]?.children[0]?.token?.text;
    if (key) used.add(unquote(key));
  }
  return type.fields.filter((field) => !used.has(field.name)).map((field) => ({
    label: field.name,
    detail: `${field.type}${field.required ? ", required" : field.hasDefault ? ", defaulted" : ", optional"}${field.defaultValue !== undefined ? ` = ${field.defaultValue}` : ""}`,
    insertText: `${field.name} = `,
    sortText: `${field.required ? "0" : "1"}_${field.name}`,
    kind: vscode.CompletionItemKind.Field,
  }));
}

function declaredTypeAt(
  root: SyntaxNode,
  offset: number,
  schema: SchemaSnapshot | undefined,
): string | undefined {
  const declaration = enclosingNode(root, offset, (node) =>
    node.kind === "const-declaration" || node.kind === "struct-field");
  const explicit = declaration?.children.find((child) =>
    child.kind === "type-name" || child.kind === "type-constructor" || child.kind === "union-type");
  if (!explicit) return undefined;
  const name = explicit.kind === "type-name" ? explicit.children[0]?.token?.text : undefined;
  const alias = schema?.types.find((item) => item.kind === "alias" && item.name === name);
  return alias?.label ?? name;
}

function enclosingNode(
  root: SyntaxNode,
  offset: number,
  predicate: (node: SyntaxNode) => boolean,
): SyntaxNode | undefined {
  let result: SyntaxNode | undefined;
  const visit = (node: SyntaxNode): void => {
    if (node.span.start > offset || node.span.end < offset) return;
    if (predicate(node)) result = node;
    for (const child of node.children) visit(child);
  };
  visit(root);
  return result;
}

function isTypePosition(source: string, offset: number): boolean {
  const prefix = source.slice(0, offset);
  return /(?:^|\b(?:const|type)\s+[A-Za-z_]\w*\s*:\s*|:\s*)$/.test(prefix) ||
    /(?:^|\b(?:const|type)\s+[A-Za-z_]\w*\s*:\s*|:\s*)[A-Za-z_]\w*(?:<[^>]*>)?(?:\s*\|\s*[A-Za-z_]\w*)?$/.test(prefix) ||
    /(?:^|\btype\s+[A-Za-z_]\w*\s*=\s*)$/.test(prefix) ||
    /(?:^|\btype\s+[A-Za-z_]\w*\s*=\s*)[A-Za-z_]\w*$/.test(prefix);
}

function unquote(value: string): string {
  if (!value.startsWith('"')) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value.slice(1, -1);
  }
}
