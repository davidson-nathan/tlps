import * as vscode from "vscode";
import { expectedTypeAt, type SchemaSnapshot, type SchemaType } from "./schema";
import type { DocumentAnalysis } from "./analysis";
import { parse, type SyntaxNode, type SyntaxTree } from "./syntax";
import { syntaxSizeAllowed } from "./engine";
import { builtinTypes } from "./type-vocabulary";

const keywords = new Map([
  ["const", "Declares a named constant."],
  ["struct", "Declares a struct type."],
  ["type", "Declares a type alias or union."],
  ["enum", "Declares an enumeration."],
  ["default", "Selects the default top-level constant."],
]);

export class TlpsHoverProvider implements vscode.HoverProvider {
  constructor(private readonly analysis?: DocumentAnalysis) {}

  provideHover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const source = document.getText();
    if (!syntaxSizeAllowed(source)) return undefined;
    const tree = parse(source);
    const schema = this.analysis?.snapshot(document)?.schema;
    const result = hoverData(tree, schema, document.offsetAt(position));
    if (!result) return undefined;
    return new vscode.Hover(new vscode.MarkdownString(result.markdown), new vscode.Range(
      document.positionAt(result.start),
      document.positionAt(result.end),
    ));
  }
}

export function hoverData(
  tree: SyntaxTree,
  schema: SchemaSnapshot | undefined,
  offset: number,
): { markdown: string; start: number; end: number } | undefined {
  const token = tree.tokens.find((item) => item.span.start <= offset && offset < item.span.end);
  if (!token) return undefined;
  const text = token.text;
  const declarations = tree.root.children;
  const declaration = declarations.find((node) => nameToken(node) === token);

  if (declaration?.kind === "const-declaration") {
    const name = declaration.children[1]?.token?.text ?? text;
    const typeNode = declaration.children.find((child) => isTypeNode(child.kind));
    const value = declaration.children.find((child) => isValueNode(child.kind));
    const type = typeNode ? sourceType(tree, typeNode) : inferredType(value);
    return hover(token, `**const ${name}**${type ? `: \`${type}\`` : ""}\n\nValue: ${valueSummary(value)}`);
  }
  if (declaration?.kind === "struct-declaration") {
    const type = findType(schema, text, "struct");
    return hover(token, structMarkdown(type, text));
  }
  if (declaration?.kind === "type-declaration") {
    const type = findType(schema, text, "alias") ?? findType(schema, text, "union");
    return hover(token, type ? typeMarkdown(type) : `**type ${text}**`);
  }
  if (declaration?.kind === "enum-declaration") {
    const type = findType(schema, text, "enum");
    return hover(token, type ? typeMarkdown(type) : `**enum ${text}**`);
  }
  if (declaration?.kind === "default-declaration") {
    return hover(token, `**default** selects \`${declaration.children[1]?.token?.text ?? ""}\` as the default constant.`);
  }

  const ref = findReference(tree, token);
  if (ref) {
    const declaration = tree.root.children.find((node) =>
      node.kind === "const-declaration" && node.children[1]?.token?.text === text);
    const declaredName = declaration?.children[1];
    const line = declaredName
      ? tree.source.slice(0, declaredName.span.start).split("\n").length
      : tree.source.slice(0, ref.span.start).split("\n").length;
    const value = ref.children.find((child) => child.kind === "value");
    const type = inferredType(value);
    return hover(token, `**${text}**${type ? `: \`${type}\`` : ""}\n\nDeclared on line ${line}. Value: ${valueSummary(value)}`);
  }

  if (builtinTypes.has(text)) return hover(token, `**${text}**\n\nBuilt-in TLPS type or type constructor.`);
  const type = schema?.types.find((item) => item.name === text || item.label === text);
  if (type) return hover(token, typeMarkdown(type));

  const member = enumMemberAt(tree, schema, token);
  if (member) return hover(token, `**${member.type.name}.${member.member.name}**\n\nEnum member value: \`${formatValue(member.member.value)}\`.`);

  if (keywords.has(text)) return hover(token, `**${text}**\n\n${keywords.get(text)}`);
  return undefined;
}

function typeMarkdown(type: SchemaType): string {
  if (type.kind === "struct") return structMarkdown(type, type.name);
  if (type.kind === "enum") {
    const members = type.members.map((member) => `| \`${member.name}\` | \`${formatValue(member.value)}\` |`);
    return `**enum ${type.name}**: \`${type.label}\`\n\n| Member | Value |\n| --- | --- |\n${members.join("\n")}`;
  }
  const branches = type.branches.map((branch) => `- \`${branch}\``).join("\n");
  const rule = type.requiresDiscriminator
    ? `\n\nDiscriminator: \`${type.discriminatorKey ?? "$type"}\`.`
    : "";
  return `**${type.kind === "union" ? "union" : "type"} ${type.name}**: \`${type.label}\`${branches ? `\n\nBranches:\n${branches}` : ""}${rule}`;
}

function structMarkdown(type: SchemaType | undefined, name: string): string {
  if (!type) return `**struct ${name}**`;
  const rows = type.fields.map((field) => {
    const state = field.required ? "required" : field.optional ? "optional" : "not required";
    const defaultText = field.hasDefault ? ", defaulted" : "";
    return `| \`${field.name}\` | \`${field.type}\` | ${state}${defaultText} |`;
  });
  return `**struct ${type.name}**\n\n| Field | Type | Requirement |\n| --- | --- | --- |\n${rows.join("\n")}`;
}

function enumMemberAt(
  tree: SyntaxTree,
  schema: SchemaSnapshot | undefined,
  token: SyntaxTree["tokens"][number],
): { type: SchemaType; member: SchemaType["members"][number] } | undefined {
  if (token.kind !== "STRING") return undefined;
  const enumDeclaration = findContaining(tree.root, token.span.start, (node) => node.kind === "enum-member");
  if (enumDeclaration) {
    const declaration = tree.root.children.find((node) =>
      node.kind === "enum-declaration" && node.children.includes(enumDeclaration));
    const name = declaration?.children[1]?.token?.text;
    const type = schema?.types.find((item) => item.kind === "enum" && item.name === name);
    const memberName = enumDeclaration.children[0]?.token?.text;
    const member = type?.members.find((item) => item.name === memberName);
    if (type && member) return { type, member };
  }
  const valueNode = findContaining(tree.root, token.span.start, (node) => node.kind === "scalar-value");
  if (!valueNode) return undefined;
  const expected = expectedTypeAt(tree, schema, token.span.start);
  const type = schema?.types.find((item) => item.kind === "enum" && (item.name === expected || item.label === expected));
  if (!type) return undefined;
  let value: unknown;
  try { value = JSON.parse(token.text); } catch { value = token.text.slice(1, -1); }
  const member = type.members.find((item) => item.value === value);
  return member ? { type, member } : undefined;
}

function findReference(tree: SyntaxTree, token: SyntaxTree["tokens"][number]): SyntaxNode | undefined {
  return findContaining(tree.root, token.span.start, (node) =>
    node.kind === "reference" && node.children.some((child) => child.token === token));
}

function findContaining(
  root: SyntaxNode,
  offset: number,
  predicate: (node: SyntaxNode) => boolean,
): SyntaxNode | undefined {
  let found: SyntaxNode | undefined;
  const visit = (node: SyntaxNode): void => {
    if (node.span.start > offset || node.span.end < offset) return;
    if (predicate(node)) found = node;
    for (const child of node.children) visit(child);
  };
  visit(root);
  return found;
}

function nameToken(node: SyntaxNode): SyntaxNode["token"] | undefined {
  const index = node.kind === "default-declaration" ? 1 : 1;
  return node.children[index]?.token;
}

function findType(schema: SchemaSnapshot | undefined, name: string, kind: string): SchemaType | undefined {
  return schema?.types.find((item) => item.name === name && item.kind === kind);
}

function isTypeNode(kind: SyntaxNode["kind"]): boolean {
  return kind === "type-name" || kind === "type-constructor" || kind === "union-type";
}

function isValueNode(kind: SyntaxNode["kind"]): boolean {
  return kind === "scalar-value" || kind === "reference" || kind === "array-value" ||
    kind === "object-value" || kind === "struct-value" || kind === "forced-instantiation";
}

function sourceType(tree: SyntaxTree, node: SyntaxNode): string {
  return tree.source.slice(node.span.start, node.span.end).trim();
}

function inferredType(node: SyntaxNode | undefined): string {
  if (!node) return "";
  if (node.kind === "struct-value" || node.kind === "forced-instantiation") {
    return node.children[0]?.token?.text ?? "";
  }
  const token = node.children[0]?.token;
  if (!token) return "";
  if (token.kind === "STRING") return "string";
  if (token.kind === "BOOLEAN") return "bool";
  if (token.kind === "NUMBER") return /[.eE]/.test(token.text) ? "float64" : "int64";
  if (token.kind === "NULL") return "null";
  return "";
}

function valueSummary(node: SyntaxNode | undefined): string {
  if (!node) return "not available";
  const value = node.span.end - node.span.start > 80
    ? `${node.span.end - node.span.start} characters`
    : node.token?.text ?? node.children.find((child) => child.token)?.token?.text ??
      (node.kind === "struct-value" || node.kind === "forced-instantiation"
        ? `${node.children[0]?.token?.text ?? "struct"} instantiation`
        : node.kind.replace("-value", ""));
  return `\`${value}\``;
}

function formatValue(value: unknown): string {
  if (value === undefined) return "unspecified";
  return typeof value === "string" ? JSON.stringify(value) : String(value);
}

function hover(token: SyntaxTree["tokens"][number], markdown: string) {
  return { markdown, start: token.span.start, end: token.span.end };
}
