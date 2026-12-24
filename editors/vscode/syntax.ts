import { lex, type Span, type Token, type TokenKind } from "./lexer";

export type SyntaxKind =
  | "document" | "const-declaration" | "struct-declaration" | "struct-field"
  | "type-declaration" | "enum-declaration" | "enum-member" | "default-declaration"
  | "type-name" | "type-constructor" | "union-type" | "value" | "scalar-value"
  | "reference" | "array-value" | "object-value" | "object-entry"
  | "struct-value" | "forced-instantiation" | "struct-entry"
  | "token" | "error";

export interface SyntaxNode {
  kind: SyntaxKind;
  span: Span;
  children: SyntaxNode[];
  synthetic: boolean;
  error: boolean;
  token?: Token;
}

export interface SyntaxTree {
  source: string;
  root: SyntaxNode;
  tokens: Token[];
}

const trivia = new Set<TokenKind>(["WHITESPACE", "LINE_COMMENT", "BLOCK_COMMENT"]);
const declarationStarts = new Set<TokenKind>(["CONST", "STRUCT", "TYPE", "ENUM", "DEFAULT"]);
const typeNames = new Set<TokenKind>(["IDENT", "NULL"]);
const valueStarts = new Set<TokenKind>([
  "NULL", "BOOLEAN", "STRING", "NUMBER", "IDENT", "[", "{",
]);

class Parser {
  private readonly significant: Token[];
  private position = 0;
  private depth = 0;
  private typeDepth = 0;

  constructor(private readonly source: string, readonly tokens: Token[]) {
    this.significant = tokens.filter((token) => !trivia.has(token.kind));
  }

  parse(): SyntaxTree {
    const children: SyntaxNode[] = [];
    while (!this.at("EOF")) {
      const start = this.position;
      if (declarationStarts.has(this.current().kind)) children.push(this.declaration());
      else children.push(this.unexpected("expected a declaration"));
      if (start === this.position) children.push(this.unexpected("unable to parse declaration"));
    }
    const root = this.node("document", children, 0, this.source.length);
    return { source: this.source, root, tokens: this.tokens };
  }

  private declaration(): SyntaxNode {
    switch (this.current().kind) {
      case "CONST": return this.constDeclaration();
      case "STRUCT": return this.structDeclaration();
      case "TYPE": return this.typeDeclaration();
      case "ENUM": return this.enumDeclaration();
      case "DEFAULT": return this.defaultDeclaration();
      default: return this.unexpected("expected a declaration");
    }
  }

  private constDeclaration(): SyntaxNode {
    const start = this.position;
    const children = [this.take()];
    children.push(this.expect("IDENT", "expected a constant name"));
    if (this.at(":")) {
      children.push(this.take(), this.typeExpression());
    }
    children.push(this.expect("=", "expected '=' in constant declaration"));
    children.push(this.parseValue());
    if (this.at(";")) children.push(this.take());
    return this.node("const-declaration", children, start);
  }

  private structDeclaration(): SyntaxNode {
    const start = this.position;
    const children = [this.take(), this.expect("IDENT", "expected a struct name"),
      this.expect("{", "expected '{' after struct name")];
    while (!this.at("}") && !this.at("EOF") && !declarationStarts.has(this.current().kind)) {
      if (this.at(";")) {
        children.push(this.take());
        continue;
      }
      const before = this.position;
      if (this.at("IDENT")) {
        const fieldStart = this.position;
        const field = [this.take()];
        if (this.at(":")) field.push(this.take(), this.typeExpression());
        if (this.at("=")) field.push(this.take(), this.parseValue());
        else if (field.length === 1) field.push(this.missing("expected ':' or '=' after field name"));
        children.push(this.node("struct-field", field, fieldStart));
        if (this.at(";")) children.push(this.take());
        else if (!this.at("}") && !this.at("EOF") && !this.at("IDENT")) {
          children.push(this.unexpected("expected another field or '}'"));
        }
      } else children.push(this.unexpected("expected a struct field"));
      if (before === this.position) children.push(this.unexpected("unable to parse struct field"));
    }
    children.push(this.expect("}", "expected '}' after struct fields"));
    if (this.at(";")) children.push(this.take());
    return this.node("struct-declaration", children, start);
  }

  private typeDeclaration(): SyntaxNode {
    const start = this.position;
    const children = [this.take(), this.expect("IDENT", "expected a type name"),
      this.expect("=", "expected '=' in type declaration"), this.typeExpression()];
    if (this.at(";")) children.push(this.take());
    return this.node("type-declaration", children, start);
  }

  private enumDeclaration(): SyntaxNode {
    const start = this.position;
    const children = [this.take(), this.expect("IDENT", "expected an enum name"),
      this.expect(":", "expected ':' after enum name"), this.enumUnderlying(),
      this.expect("{", "expected '{' after enum underlying type")];
    while (!this.at("}") && !this.at("EOF") && !declarationStarts.has(this.current().kind)) {
      if (this.at(";")) {
        children.push(this.take());
        continue;
      }
      const before = this.position;
      if (this.at("IDENT")) {
        const memberStart = this.position;
        const member = [this.take(), this.expect("=", "expected '=' after enum member name")];
        if (this.at("STRING") || this.at("NUMBER")) member.push(this.take());
        else member.push(this.missing("expected a string or number enum value"));
        children.push(this.node("enum-member", member, memberStart));
        if (this.at(";")) children.push(this.take());
        else if (!this.at("}") && !this.at("EOF") && !this.at("IDENT")) {
          children.push(this.unexpected("expected another enum member or '}'"));
        }
      } else children.push(this.unexpected("expected an enum member"));
      if (before === this.position) children.push(this.unexpected("unable to parse enum member"));
    }
    children.push(this.expect("}", "expected '}' after enum members"));
    if (this.at(";")) children.push(this.take());
    return this.node("enum-declaration", children, start);
  }

  private enumUnderlying(): SyntaxNode {
    if (this.at("IDENT") && ["string", "int8", "int16", "int32", "int64",
      "uint8", "uint16", "uint32", "uint64"].includes(this.current().text)) return this.take();
    return this.missing("expected an enum underlying type");
  }

  private defaultDeclaration(): SyntaxNode {
    const start = this.position;
    const children = [this.take(), this.expect("IDENT", "expected a default target")];
    if (this.at(";")) children.push(this.take());
    return this.node("default-declaration", children, start);
  }

  private typeExpression(): SyntaxNode {
    if (this.typeDepth >= 256) return this.unexpected("maximum type nesting depth exceeded");
    const start = this.position;
    const children = [this.typePrimary()];
    while (this.at("|")) children.push(this.take(), this.typePrimary());
    return children.length === 1 ? children[0] : this.node("union-type", children, start);
  }

  private typePrimary(): SyntaxNode {
    const start = this.position;
    if (this.at("IDENT") && ["array", "map", "tuple", "optional"].includes(this.current().text)) {
      const constructor = this.take();
      const children = [constructor, this.expect("<", "expected '<' after type constructor")];
      const constructorName = constructor.token?.text;
      const multipleArguments = constructorName === "tuple" || constructorName === "map";
      if (!this.at(">") && !this.at("EOF")) {
        this.typeDepth++;
        try {
          children.push(this.typeExpression());
          while (multipleArguments && this.at(",")) {
            children.push(this.take());
            if (this.at(">")) break;
            children.push(this.typeExpression());
          }
        } finally {
          this.typeDepth--;
        }
      } else children.push(this.missing("expected a type argument"));
      children.push(this.expect(">", "expected '>' after type arguments"));
      return this.node("type-constructor", children, start);
    }
    if (typeNames.has(this.current().kind)) return this.node("type-name", [this.take()], start);
    return this.missing("expected a type");
  }

  private parseValue(): SyntaxNode {
    const start = this.position;
    if (this.depth >= 512) return this.unexpected("maximum collection nesting depth exceeded");
    if (this.at("[")) return this.collection("array-value", "[", "]", "value");
    if (this.at("{")) return this.collection("object-value", "{", "}", "object-entry");
    if (this.at("IDENT") && (this.peek(1).kind === "{" || (this.peek(1).kind === "!" && this.peek(2).kind === "{"))) {
      const children = [this.take()];
      const forced = this.at("!");
      if (forced) children.push(this.take());
      children.push(this.take());
      return this.entries(forced ? "forced-instantiation" : "struct-value", children, start, "struct-entry", "=");
    }
    if (valueStarts.has(this.current().kind)) {
      const token = this.current();
      const kind = token.kind === "IDENT" ? "reference" : "scalar-value";
      return this.node(kind, [this.take()], start);
    }
    return this.missing("expected a value");
  }

  private collection(kind: "array-value" | "object-value", open: "{" | "[", close: "}" | "]", entry: "value" | "object-entry"): SyntaxNode {
    const start = this.position;
    const children = [this.take()];
    this.depth++;
    children.push(...this.entryList(entry, close, entry === "value" ? "," : ":"));
    this.depth--;
    children.push(this.expect(close, `expected '${close}' after ${kind === "array-value" ? "array" : "object"}`));
    return this.node(kind, children, start);
  }

  private entries(kind: "struct-value" | "forced-instantiation", children: SyntaxNode[], start: number, entry: "struct-entry", separator: "="): SyntaxNode {
    this.depth++;
    children.push(...this.entryList(entry, "}", separator));
    this.depth--;
    children.push(this.expect("}", "expected '}' after struct entries"));
    return this.node(kind, children, start);
  }

  private entryList(entry: "value" | "object-entry" | "struct-entry", close: "}" | "]", separator: ":" | "=" | ","): SyntaxNode[] {
    const children: SyntaxNode[] = [];
    while (!this.at(close) && !this.at("EOF") && !declarationStarts.has(this.current().kind)) {
      const before = this.position;
      if (entry === "value") children.push(this.parseValue());
      else {
        const entryStart = this.position;
        const part = [this.key(), this.expect(separator, `expected '${separator}' after key`), this.parseValue()];
        children.push(this.node(entry, part, entryStart));
      }
      if (this.at(",")) {
        children.push(this.take());
        if (this.at(close)) break;
      } else if (!this.at(close) && !this.at("EOF")) {
        children.push(this.unexpected("expected ',' between entries"));
      }
      if (before === this.position) children.push(this.unexpected("unable to parse entry"));
    }
    return children;
  }

  private key(): SyntaxNode {
    if (this.at("IDENT") || this.at("STRING")) return this.node("token", [this.take()], this.position - 1);
    return this.missing("expected an identifier or string key");
  }

  private expect(kind: TokenKind, message: string): SyntaxNode {
    if (this.at(kind)) return this.take();
    return this.missing(message);
  }

  private missing(message: string): SyntaxNode {
    const offset = this.current().span.start;
    return { kind: "error", span: { start: offset, end: offset }, children: [], synthetic: true, error: true };
  }

  private unexpected(_message: string): SyntaxNode {
    const token = this.take();
    return { kind: "error", span: token.span, children: [token], synthetic: false, error: true };
  }

  private take(): SyntaxNode {
    const token = this.current();
    if (token.kind !== "EOF") this.position++;
    return this.tokenNode(token);
  }

  private tokenNode(token: Token): SyntaxNode {
    return { kind: token.kind === "ERROR" ? "error" : "token", span: token.span, children: [],
      synthetic: false, error: token.kind === "ERROR" || Boolean(token.error), token };
  }

  private node(kind: SyntaxKind, children: SyntaxNode[], start: number, end?: number): SyntaxNode {
    const first = children[0]?.span.start ?? this.current().span.start;
    const last = children.at(-1)?.span.end ?? first;
    return { kind, span: { start: start < this.significant.length ? this.significant[start].span.start : first,
      end: end ?? last }, children, synthetic: false, error: children.some((child) => child.error) };
  }

  private current(): Token { return this.significant[Math.min(this.position, this.significant.length - 1)]; }
  private peek(distance: number): Token { return this.significant[Math.min(this.position + distance, this.significant.length - 1)]; }
  private at(kind: TokenKind): boolean { return this.current().kind === kind; }
}

export function parse(source: string): SyntaxTree {
  const tokens = lex(source);
  const tree = new Parser(source, tokens).parse();
  for (const token of tokens) {
    if (token.kind === "ERROR" || token.error) {
      const leaf = { kind: "error" as const, span: token.span, children: [], synthetic: false, error: true, token };
      tree.root.children.push(leaf);
      tree.root.error = true;
    }
  }
  tree.root.children.sort((a, b) => a.span.start - b.span.start);
  return tree;
}

export function leaves(tree: SyntaxTree): Token[] {
  return tree.tokens.filter((token) => token.kind !== "EOF");
}
