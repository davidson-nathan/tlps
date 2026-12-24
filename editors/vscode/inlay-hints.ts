import * as vscode from "vscode";
import type { AnalysisSnapshot } from "./analysis";
import { expectedTypeAt, type SchemaSnapshot } from "./schema";
import { parse, type SyntaxNode, type SyntaxTree } from "./syntax";
import { syntaxSizeAllowed } from "./engine";

interface ValueFact {
  name: string;
  resolvedType?: string;
}

interface HintData {
  offset: number;
  label: string;
  kind: "type" | "parameter";
  anchor?: "content" | "closing";
}

export class TlpsInlayHintsProvider implements vscode.InlayHintsProvider {
  constructor(private readonly analysis: { snapshot(document: vscode.TextDocument): AnalysisSnapshot | undefined }) {}

  provideInlayHints(
    document: vscode.TextDocument,
    _range: vscode.Range,
    _token: vscode.CancellationToken,
  ): vscode.InlayHint[] {
    const snapshot = this.analysis.snapshot(document);
    const source = document.getText();
    if (!snapshot || !syntaxSizeAllowed(source)) return [];
    return inlayHintData(parse(source), snapshot).map((item) => {
      const hint = new vscode.InlayHint(
        document.positionAt(item.offset),
        item.label,
        item.kind === "type" ? vscode.InlayHintKind.Type : vscode.InlayHintKind.Parameter,
      );
      hint.paddingLeft = true;
      return hint;
    });
  }
}

export function inlayHintData(tree: SyntaxTree, snapshot: AnalysisSnapshot): HintData[] {
  if (snapshot.schemaOrigin === "stale") return [];
  const hints: HintData[] = [];
  const schema = snapshot.schema;
  const facts = (schema as (SchemaSnapshot & { valueFacts?: ValueFact[] }) | undefined)?.valueFacts ?? [];
  for (const declaration of tree.root.children) {
    if (declaration.kind !== "const-declaration") continue;
    const name = declaration.children[1]?.token;
    const explicitType = declaration.children.some((child) =>
      child.kind === "type-name" || child.kind === "type-constructor" || child.kind === "union-type");
    const fact = facts.find((item) => item.name === name?.text);
    if (name && !explicitType && fact?.resolvedType) {
      hints.push({ offset: name.span.end, label: `: ${fact.resolvedType}`, kind: "type" });
    }
  }

  if (!schema) return hints;
  for (const node of walk(tree.root)) {
    if (node.kind === "scalar-value") {
      const token = node.children[0]?.token;
      if (token?.kind !== "STRING") continue;
      const expected = expectedTypeAt(tree, schema, token.span.start) ??
        structEntryType(tree.root, token.span.start, schema);
      const enumType = schema.types.find((type) =>
        type.kind === "enum" && (type.name === expected || type.label === expected));
      if (!enumType) continue;
      let value: unknown;
      try { value = JSON.parse(token.text); } catch { continue; }
      const member = enumType.members.find((item) => item.value === value);
      if (member) hints.push({
        offset: token.span.end,
        label: ` ${enumType.name}.${member.name}`,
        kind: "parameter",
      });
    }
    if (node.kind !== "struct-value" && node.kind !== "forced-instantiation") continue;
    const typeName = node.children[0]?.token?.text;
    const type = schema.types.find((item) => item.kind === "struct" && item.name === typeName);
    if (!type) continue;
    const present = new Set(node.children
      .filter((child) => child.kind === "struct-entry")
      .map((entry) => entry.children[0]?.token?.text ?? entry.children[0]?.children[0]?.token?.text)
      .filter((value): value is string => Boolean(value))
      .map(unquote));
    const omitted = type.fields.filter((field) => field.hasDefault && !present.has(field.name));
    if (!omitted.length) continue;
    const closingBrace = node.children.at(-1);
    const close = closingBrace?.token?.kind === "}" ? closingBrace.token : undefined;
    if (close) hints.push({
      offset: close.span.start,
      label: ` defaults: ${omitted.map((field) => field.name).join(", ")}`,
      kind: "parameter",
      anchor: "closing",
    });
  }
  // Hints at equal offsets keep content hints before closing-delimiter hints,
  // so ordering never depends on traversal order.
  return hints.sort((left, right) =>
    left.offset - right.offset || anchorRank(left) - anchorRank(right));
}

function anchorRank(hint: HintData): number {
  return hint.anchor === "closing" ? 1 : 0;
}

function* walk(node: SyntaxNode): Iterable<SyntaxNode> {
  yield node;
  for (const child of node.children) yield* walk(child);
}

function structEntryType(
  root: SyntaxNode,
  offset: number,
  schema: SchemaSnapshot,
): string | undefined {
  let result: string | undefined;
  const visit = (node: SyntaxNode): void => {
    if (node.span.start > offset || node.span.end < offset) return;
    if (node.kind === "struct-value" || node.kind === "forced-instantiation") {
      const name = node.children[0]?.token?.text;
      const type = schema.types.find((item) => item.kind === "struct" && item.name === name);
      const entry = node.children.find((child) =>
        child.kind === "struct-entry" && child.span.start <= offset && offset <= child.span.end);
      const key = entry?.children[0]?.token?.text ?? entry?.children[0]?.children[0]?.token?.text;
      result = type?.fields.find((field) => field.name === unquote(key ?? ""))?.type;
    }
    for (const child of node.children) visit(child);
  };
  visit(root);
  return result;
}

function unquote(value: string): string {
  if (!value.startsWith('"')) return value;
  try { return JSON.parse(value); } catch { return value.slice(1, -1); }
}
