import type { EngineDiagnostic } from "./engine";
import { byteSpanToIndexRange } from "./positions";
import { diagnosticMessage } from "./diagnostic-guidance";
import { parse, type SyntaxNode } from "./syntax";
import { syntaxSizeAllowed } from "./engine";

export interface DiagnosticRecord {
  range: { start: number; end: number };
  message: string;
  severity: number;
  code: string;
  category: string;
  related: Array<{ range: { start: number; end: number }; message: string }>;
}

export function isCurrentVersion(resultVersion: number, currentVersion: number): boolean {
  return resultVersion === currentVersion;
}

export function convertDiagnostics(
  text: string,
  diagnostics: readonly EngineDiagnostic[],
): DiagnosticRecord[] {
  const converted: DiagnosticRecord[] = [];
  let tree: ReturnType<typeof parse> | undefined;
  for (const item of diagnostics) {
    const start = finiteOffset(item.offset);
    const end = finiteOffset(item.endOffset, start);
    const range = byteSpanToIndexRange(text, start, end);
    const code = diagnosticCode(item);
    const related = (item.related ?? []).map((span) => {
      const relatedRange = byteSpanToIndexRange(
        text,
        finiteOffset(span.offset),
        finiteOffset(span.endOffset, span.offset),
      );
      return { range: relatedRange, message: span.label || span.message || item.message };
    });
    const truncated = code === "TLPS9001" || code === "TLPS7005";
    if (!truncated && !related.length && /^TLPS(?:2004|600[1-9]|6010)$/.test(code) && syntaxSizeAllowed(text)) {
      tree ??= parse(text);
      related.push(...declarationLinks(tree.root, range.start, code));
    }
    converted.push({
      range,
      message: diagnosticMessage(text, range.start, item.message, range.end),
      severity: truncated ? 2 : severity(item.severity),
      code,
      category: diagnosticCategory(item.phase, code),
      related: truncated ? [] : related,
    });
  }
  return converted;
}

function finiteOffset(value: unknown, fallback: unknown = 0): number {
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return typeof fallback === "bigint" ? Number(fallback) :
    typeof fallback === "number" && Number.isFinite(fallback) ? fallback : 0;
}

function diagnosticCode(item: EngineDiagnostic): string {
  if (typeof item.code === "string" && /^TLPS\d{4}$/.test(item.code)) return item.code;
  const code = typeof item.code === "number" ? item.code : Number(item.code);
  return Number.isInteger(code) && code >= 0 ? `TLPS${String(code).padStart(4, "0")}` : "TLPS0000";
}

function severity(value: unknown): number {
  return value === 1 ? 0 : value === 2 ? 1 : value === 3 ? 2 : 0;
}

export function diagnosticCategory(phase: unknown, code: string): string {
  const phases: Record<string, string> = { "1": "Lexical", "2": "Syntax", "3": "Resolution",
    "4": "Inference", "5": "Validation", "6": "Conversion", "7": "Encoding" };
  if (typeof phase === "string" && /^[a-z]+$/i.test(phase)) return phase[0].toUpperCase() + phase.slice(1).toLowerCase();
  if (phase !== undefined && phases[String(phase)]) return phases[String(phase)];
  const group = code.match(/^TLPS(\d)/)?.[1];
  return ({ "1": "Lexical", "2": "Syntax", "3": "Resolution", "4": "Resolution",
    "5": "Inference", "6": "Validation", "7": "Limits", "8": "Encoding", "9": "Limits" } as Record<string, string>)[group ?? ""] ?? "Other";
}

// Supplement native related spans with a directly named local type declaration.
function declarationLinks(root: SyntaxNode, offset: number, code: string): Array<{ range: { start: number; end: number }; message: string }> {
  const declarations = new Map<string, SyntaxNode>();
  for (const node of root.children) {
    if (!["struct-declaration", "enum-declaration", "type-declaration"].includes(node.kind)) continue;
    const token = node.children[1]?.token;
    if (token) declarations.set(token.text, node);
  }
  const enclosing: SyntaxNode[] = [];
  const visit = (node: SyntaxNode): void => {
    if (offset < node.span.start || offset > node.span.end) return;
    enclosing.push(node);
    node.children.forEach(visit);
  };
  visit(root);
  for (const node of enclosing.reverse()) {
    let name: string | undefined;
    if (node.kind === "struct-value" || node.kind === "forced-instantiation") name = node.children[0]?.token?.text;
    if (node.kind === "const-declaration") {
      const type = node.children.find((child) => child.kind === "type-name");
      name = type?.children[0]?.token?.text;
    }
    if (!name) continue;
    const declaration = declarations.get(name);
    const token = declaration?.children[1]?.token;
    if (!token) continue;
    const links = [{ range: token.span, message: `Type '${name}' declared here` }];
    if (code === "TLPS6004" && declaration?.kind === "struct-declaration" && node.kind !== "const-declaration") {
      const supplied = new Set(node.children.filter((child) => child.kind === "struct-entry")
        .map((entry) => entry.children[0]?.token?.text ?? entry.children[0]?.children[0]?.token?.text));
      for (const field of declaration.children.filter((child) => child.kind === "struct-field")) {
        const fieldToken = field.children[0]?.token;
        const hasDefault = field.children.some((child) => child.token?.kind === "=");
        const optional = field.children.some((child) => child.kind === "type-constructor" && child.children[0]?.token?.text === "optional");
        if (fieldToken && !supplied.has(fieldToken.text) && !hasDefault && !optional) {
          links.push({ range: fieldToken.span, message: `Required field '${fieldToken.text}' declared here` });
        }
      }
    }
    return links;
  }
  return [];
}
