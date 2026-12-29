import * as vscode from "vscode";
import { lex, type Token } from "./lexer";
import { parse, type SyntaxNode } from "./syntax";
import { syntaxSizeAllowed } from "./engine";

const wordKinds = new Set(["IDENT", "STRING", "NUMBER", "BOOLEAN", "NULL", "CONST", "STRUCT", "TYPE", "ENUM", "DEFAULT"]);

export function format(source: string, indentSize = 2, insertSpaces = true): string {
  if (!syntaxSizeAllowed(source)) return source;
  const tree = parse(source);
  if (tree.root.error) return source;

  const boundaries = new Map<number, number>();
  for (const node of tree.root.children) addBoundary(boundaries, node.span.start, 2);
  collectBoundaries(tree.root, boundaries);

  const tokens = tree.tokens.filter((token) => token.kind !== "EOF" && token.kind !== "WHITESPACE");
  if (tokens.length === 0) return source;
  const formatter = new TokenFormatter(tokens, boundaries, indentSize, insertSpaces);
  return formatter.render();
}

export class TlpsDocumentFormattingProvider implements vscode.DocumentFormattingEditProvider {
  provideDocumentFormattingEdits(document: vscode.TextDocument, options?: vscode.FormattingOptions): vscode.TextEdit[] {
    const original = document.getText();
    if (!syntaxSizeAllowed(original)) return [];
    const formatted = format(original, Math.max(1, Math.min(16, options?.tabSize ?? 2)), options?.insertSpaces ?? true);
    if (formatted === original) return [];

    let prefix = 0;
    const maxPrefix = Math.min(original.length, formatted.length);
    while (prefix < maxPrefix && original[prefix] === formatted[prefix]) prefix++;
    if (isSurrogateBoundary(original, prefix) || isSurrogateBoundary(formatted, prefix)) prefix--;
    let suffix = 0;
    while (
      suffix < original.length - prefix &&
      suffix < formatted.length - prefix &&
      original[original.length - suffix - 1] === formatted[formatted.length - suffix - 1]
    ) suffix++;
    if (isSurrogateBoundary(original, original.length - suffix) ||
      isSurrogateBoundary(formatted, formatted.length - suffix)) suffix--;
    const range = new vscode.Range(
      document.positionAt(prefix),
      document.positionAt(original.length - suffix),
    );
    return [vscode.TextEdit.replace(range, formatted.slice(prefix, formatted.length - suffix))];
  }
}

class TokenFormatter {
  private output = "";
  private depth = 0;
  private readonly stack: string[] = [];

  constructor(
    private readonly tokens: Token[],
    private readonly boundaries: Map<number, number>,
    private readonly indentSize: number,
    private readonly insertSpaces: boolean,
  ) {}

  render(): string {
    for (let index = 0; index < this.tokens.length; index++) {
      const token = this.tokens[index];
      const next = this.tokens[index + 1];
      const boundary = this.boundaries.get(token.span.start);
      if (boundary !== undefined && this.output.trimEnd().length > 0) {
        this.newline(boundary);
      }
      if (token.kind === "LINE_COMMENT") {
        this.space();
        this.write(token.text);
        this.newline();
        continue;
      }
      if (token.kind === "BLOCK_COMMENT") {
        this.space();
        this.write(token.text);
        if (token.text.includes("\n")) this.newline();
        else this.space();
        continue;
      }
      switch (token.kind) {
        case "{":
        case "[":
          this.open(token.kind, next);
          break;
        case "}":
        case "]":
          this.close(token.kind);
          break;
        case ",":
          this.trimSpaces();
          this.write(",");
          if (this.stack.at(-1) === "{" || this.stack.at(-1) === "[") this.newline();
          else this.space();
          break;
        case ";":
          this.trimSpaces();
          this.write(";");
          this.newline(this.stack.length === 0 ? 2 : 1);
          break;
        case "=":
        case "|":
          this.space();
          this.write(token.text);
          this.space();
          break;
        case ":":
          this.trimSpaces();
          this.write(token.text);
          this.space();
          break;
        default:
          if (needsWordSpace(this.previousToken(), token)) this.space();
          this.write(token.text);
      }
      this.previous = token;
    }
    return `${this.output.trimEnd()}\n`;
  }

  private previous?: Token;

  private previousToken(): Token | undefined {
    return this.previous;
  }

  private open(kind: string, next: Token | undefined): void {
    this.space();
    this.write(kind);
    this.stack.push(kind);
    if (next?.kind === (kind === "{" ? "}" : "]")) return;
    this.depth++;
    this.newline();
  }

  private close(kind: string): void {
    this.trimSpaces();
    if (this.stack.length > 0) {
      this.stack.pop();
      this.depth = Math.max(0, this.depth - 1);
    }
    if (this.output.length > 0 && !this.output.endsWith("\n")) this.newline();
    this.write(kind);
  }

  private write(text: string): void {
    if (this.output.length === 0 || this.output.endsWith("\n")) {
      this.output += this.insertSpaces ? " ".repeat(this.depth * this.indentSize) : "\t".repeat(this.depth);
    }
    this.output += text;
  }

  private space(): void {
    if (this.output.length > 0 && !/[ \n]$/.test(this.output)) this.output += " ";
  }

  private newline(count = 1): void {
    this.trimSpaces();
    while (this.output.endsWith("\n")) this.output = this.output.slice(0, -1);
    this.output += "\n".repeat(count);
  }

  private trimSpaces(): void {
    this.output = this.output.replace(/[ \t]+$/g, "");
  }
}

function needsWordSpace(previous: Token | undefined, current: Token): boolean {
  return previous !== undefined && wordKinds.has(previous.kind) && wordKinds.has(current.kind);
}

function addBoundary(boundaries: Map<number, number>, offset: number, count: number): void {
  boundaries.set(offset, Math.max(boundaries.get(offset) ?? 1, count));
}

function isSurrogateBoundary(value: string, offset: number): boolean {
  return offset > 0 && offset < value.length &&
    /[\uD800-\uDBFF]/.test(value[offset - 1]) && /[\uDC00-\uDFFF]/.test(value[offset]);
}

function collectBoundaries(node: SyntaxNode, boundaries: Map<number, number>): void {
  if (node.kind === "struct-field" || node.kind === "enum-member") {
    addBoundary(boundaries, node.span.start, 1);
  }
  for (const child of node.children) collectBoundaries(child, boundaries);
}

