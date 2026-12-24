export type TokenKind =
  | "EOF"
  | "ERROR"
  | "WHITESPACE"
  | "LINE_COMMENT"
  | "BLOCK_COMMENT"
  | "IDENT"
  | "STRING"
  | "NUMBER"
  | "BOOLEAN"
  | "NULL"
  | "CONST"
  | "STRUCT"
  | "TYPE"
  | "ENUM"
  | "DEFAULT"
  | "="
  | ":"
  | "!"
  | "|"
  | "<"
  | ">"
  | ","
  | ";"
  | "{"
  | "}"
  | "["
  | "]";

export interface Position {
  line: number;
  column: number;
  offset: number;
}

export interface Span {
  start: number;
  end: number;
}

export interface Token {
  kind: TokenKind;
  text: string;
  span: Span;
  startPos: Position;
  endPos: Position;
  error?: string;
  errorSpan?: Span;
}

interface Mark {
  offset: number;
  line: number;
  column: number;
}

const punctuation: Record<string, TokenKind> = {
  "=": "=",
  ":": ":",
  "!": "!",
  "|": "|",
  "<": "<",
  ">": ">",
  ",": ",",
  ";": ";",
  "{": "{",
  "}": "}",
  "[": "[",
  "]": "]",
};

const keywords: Record<string, TokenKind> = {
  const: "CONST",
  struct: "STRUCT",
  type: "TYPE",
  enum: "ENUM",
  default: "DEFAULT",
  true: "BOOLEAN",
  false: "BOOLEAN",
  null: "NULL",
};

export class Lexer {
  private offset = 0;
  private line = 1;
  private column = 1;
  private bomChecked = false;

  constructor(private readonly source: string) {}

  next(): Token {
    if (this.offset >= this.source.length) return this.eof();
    if (!this.bomChecked) {
      this.bomChecked = true;
      if (this.source.startsWith("\uFEFF")) {
        const start = this.mark();
        this.advance();
        return this.finish(start, "ERROR", "UTF-8 byte order mark is not allowed");
      }
    }

    const start = this.mark();
    const char = this.source[this.offset];
    if (char === " " || char === "\t" || char === "\r" || char === "\n") {
      while (this.offset < this.source.length && /[ \t\r\n]/.test(this.source[this.offset])) this.advance();
      return this.finish(start, "WHITESPACE");
    }
    if (char === "/") return this.scanSlash(start);
    if (char === '"') return this.scanString(start);
    if (char === "-" && /[0-9]/.test(this.source[this.offset + 1] ?? "")) return this.scanNumber(start);
    if (/[0-9]/.test(char)) return this.scanNumber(start);
    if (/[A-Za-z_]/.test(char)) return this.scanIdentifier(start);
    if (char === "\0") {
      this.advance();
      return this.finish(start, "ERROR", "NUL character is not allowed in source");
    }
    if (char in punctuation) {
      this.advance();
      return this.finish(start, punctuation[char]);
    }
    if (char.charCodeAt(0) >= 0x80) {
      const size = this.scalarSize(this.offset);
      this.advance();
      return this.finish(
        start,
        "ERROR",
        size === 0 ? "invalid UTF-16 source character" : "non-ASCII identifier character",
      );
    }
    this.advance();
    return this.finish(start, "ERROR", "illegal character");
  }

  all(): Token[] {
    const tokens: Token[] = [];
    while (true) {
      const token = this.next();
      tokens.push(token);
      if (token.kind === "EOF") return tokens;
    }
  }

  private scanSlash(start: Mark): Token {
    const next = this.source[this.offset + 1];
    if (next === "/") {
      this.advance();
      this.advance();
      let error: string | undefined;
      while (this.offset < this.source.length && this.source[this.offset] !== "\n") {
        if (this.source[this.offset] === "\0") error ??= "NUL character is not allowed in source";
        this.advance();
      }
      return this.finish(start, "LINE_COMMENT", error);
    }
    if (next === "*") {
      this.advance();
      this.advance();
      let error: string | undefined;
      let closed = false;
      while (this.offset < this.source.length) {
        if (this.source[this.offset] === "\0") error ??= "NUL character is not allowed in source";
        if (this.source.startsWith("*/", this.offset)) {
          this.advance();
          this.advance();
          closed = true;
          break;
        }
        this.advance();
      }
      if (!closed) error ??= "unterminated block comment";
      return this.finish(start, "BLOCK_COMMENT", error);
    }
    this.advance();
    return this.finish(start, "ERROR", "illegal character");
  }

  private scanString(start: Mark): Token {
    this.advance();
    let error: string | undefined;
    let errorSpan: Span | undefined;
    let closed = false;
    while (this.offset < this.source.length) {
      const char = this.source[this.offset];
      if (char === "\0") {
        if (!error) {
          error = "NUL character is not allowed in source";
          errorSpan = { start: this.offset, end: this.offset + 1 };
        }
        this.advance();
        continue;
      }
      if (char === "\\") {
        const escapeStart = this.offset;
        this.advance();
        const escapeError = this.consumeEscape();
        if (escapeError && !error) {
          error = escapeError.message;
          errorSpan = escapeError.span;
        }
        if (this.offset === escapeStart + 1 && this.offset >= this.source.length) {
          if (!error) {
            error = "truncated escape sequence";
            errorSpan = { start: escapeStart, end: this.offset };
          }
          break;
        }
        continue;
      }
      if (char === '"') {
        this.advance();
        closed = true;
        break;
      }
      if (char.charCodeAt(0) < 0x20) {
        if (!error) {
          error = "unescaped control character in string literal";
          errorSpan = { start: this.offset, end: this.offset + 1 };
        }
        this.advance();
        continue;
      }
      if (this.scalarSize(this.offset) === 0) {
        if (!error) {
          error = "invalid UTF-16 in string literal";
          errorSpan = { start: this.offset, end: this.offset + 1 };
        }
        this.advance();
        continue;
      }
      this.advance();
    }
    if (!closed && !error) {
      error = "unterminated string literal";
      errorSpan = { start: this.offset, end: this.offset };
    }
    return this.finish(start, "STRING", error, errorSpan);
  }

  private consumeEscape(): { message: string; span: Span } | undefined {
    if (this.offset >= this.source.length) return undefined;
    const char = this.source[this.offset];
    if ('"\\/bfnrt'.includes(char)) {
      this.advance();
      return undefined;
    }
    const count = char === "x" ? 2 : char === "u" ? 4 : char === "U" ? 8 : 0;
    if (count) {
      const escapeStart = this.offset - 1;
      this.advance();
      if (this.offset + count > this.source.length) {
        while (this.offset < this.source.length) this.advance();
        return { message: "truncated numeric escape", span: { start: this.offset, end: this.offset } };
      }
      const digitsStart = this.offset;
      const digits = this.source.slice(digitsStart, digitsStart + count);
      const invalid = [...digits].findIndex((digit) => !/[0-9A-Fa-f]/.test(digit));
      if (invalid >= 0) {
        const bad = digitsStart + invalid;
        for (let i = 0; i < count; i++) this.advance();
        return { message: "invalid numeric escape", span: { start: bad, end: bad + 1 } };
      }
      for (let i = 0; i < count; i++) this.advance();
      if (count !== 2) {
        const value = Number.parseInt(digits, 16);
        if (value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) {
          return { message: "numeric escape is not a Unicode scalar value", span: { start: escapeStart, end: this.offset } };
        }
      }
      return undefined;
    }
    const escapeStart = this.offset - 1;
    this.advance();
    return { message: "unknown escape sequence", span: { start: escapeStart, end: this.offset } };
  }

  private scanNumber(start: Mark): Token {
    if (this.source[this.offset] === "-") this.advance();
    while (this.offset < this.source.length && !this.isNumberBoundary(this.source[this.offset])) this.advance();
    return this.finish(start, "NUMBER");
  }

  private scanIdentifier(start: Mark): Token {
    this.advance();
    while (this.offset < this.source.length && /[A-Za-z0-9_]/.test(this.source[this.offset])) this.advance();
    const text = this.source.slice(start.offset, this.offset);
    return this.finish(start, keywords[text] ?? "IDENT");
  }

  private isNumberBoundary(char: string): boolean {
    return " \t\r\n=:,;{}[]!|<>\"/".includes(char) || char === "\0" || char.charCodeAt(0) >= 0x80;
  }

  private scalarSize(offset: number): number {
    const code = this.source.charCodeAt(offset);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = this.source.charCodeAt(offset + 1);
      return next >= 0xdc00 && next <= 0xdfff ? 2 : 0;
    }
    return code >= 0xdc00 && code <= 0xdfff ? 0 : 1;
  }

  private advance(): void {
    const size = this.scalarSize(this.offset) || 1;
    const char = this.source[this.offset];
    this.offset += size;
    if (char === "\n") {
      this.line++;
      this.column = 1;
    } else {
      this.column++;
    }
  }

  private mark(): Mark {
    return { offset: this.offset, line: this.line, column: this.column };
  }

  private eof(): Token {
    const pos = { line: this.line, column: this.column, offset: this.offset };
    return { kind: "EOF", text: "", span: { start: this.offset, end: this.offset }, startPos: pos, endPos: pos };
  }

  private finish(start: Mark, kind: TokenKind, error?: string, errorSpan?: Span): Token {
    return {
      kind,
      text: this.source.slice(start.offset, this.offset),
      span: { start: start.offset, end: this.offset },
      startPos: { line: start.line, column: start.column, offset: start.offset },
      endPos: { line: this.line, column: this.column, offset: this.offset },
      ...(error ? { error, errorSpan: errorSpan ?? { start: start.offset, end: start.offset } } : {}),
    };
  }
}

export function lex(source: string): Token[] {
  return new Lexer(source).all();
}

export function reconstruct(tokens: readonly Token[]): string {
  return tokens.filter((token) => token.kind !== "EOF").map((token) => token.text).join("");
}
