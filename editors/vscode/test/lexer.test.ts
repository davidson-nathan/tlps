import assert from "node:assert/strict";
import test from "node:test";
import { lex, reconstruct } from "../src/lexer";

test("lexer preserves all source text, including trivia and rejected characters", () => {
  const source = '\uFEFFconst name = "é😀\\u0041"; // note\r\n/* block */ @\0';
  const tokens = lex(source);
  assert.equal(reconstruct(tokens), source);
  assert.equal(tokens.at(-1)?.kind, "EOF");
  assert.ok(tokens.some((token) => token.kind === "ERROR" && token.error?.includes("byte order mark")));
  assert.ok(tokens.some((token) => token.kind === "ERROR" && token.error === "illegal character"));
  assert.ok(tokens.some((token) => token.error?.includes("NUL character")));
});

test("lexer recognizes reserved words, identifiers, punctuation, and raw numbers", () => {
  const tokens = lex("const struct type enum default true false null _name9 -1_000.50e-1");
  assert.deepEqual(
    tokens.slice(0, -1).map(({ kind, text }) => [kind, text]),
    [
      ["CONST", "const"],
      ["WHITESPACE", " "],
      ["STRUCT", "struct"],
      ["WHITESPACE", " "],
      ["TYPE", "type"],
      ["WHITESPACE", " "],
      ["ENUM", "enum"],
      ["WHITESPACE", " "],
      ["DEFAULT", "default"],
      ["WHITESPACE", " "],
      ["BOOLEAN", "true"],
      ["WHITESPACE", " "],
      ["BOOLEAN", "false"],
      ["WHITESPACE", " "],
      ["NULL", "null"],
      ["WHITESPACE", " "],
      ["IDENT", "_name9"],
      ["WHITESPACE", " "],
      ["NUMBER", "-1_000.50e-1"],
    ],
  );
  assert.deepEqual(lex("/x")[0], {
    kind: "ERROR",
    text: "/",
    span: { start: 0, end: 1 },
    startPos: { line: 1, column: 1, offset: 0 },
    endPos: { line: 1, column: 2, offset: 1 },
    error: "illegal character",
    errorSpan: { start: 0, end: 0 },
  });
});

test("lexer retains comment and string extents while reporting malformed content", () => {
  const source = '// line\r\n/* unclosed';
  const tokens = lex(source);
  assert.deepEqual(tokens.slice(0, -1).map((token) => [token.kind, token.text]), [
    ["LINE_COMMENT", "// line\r"],
    ["WHITESPACE", "\n"],
    ["BLOCK_COMMENT", "/* unclosed"],
  ]);
  assert.equal(tokens[2].error, "unterminated block comment");

  const strings = lex('"\\x41\\uD800\\q" "bad\nline" "\\');
  assert.equal(strings[0].text, '"\\x41\\uD800\\q"');
  assert.equal(strings[0].error, "numeric escape is not a Unicode scalar value");
  assert.equal(strings[1].text, " ");
  assert.equal(strings[2].error, "unescaped control character in string literal");
  assert.equal(strings[4].error, "truncated escape sequence");
  assert.equal(reconstruct(strings), '"\\x41\\uD800\\q" "bad\nline" "\\');
});

test("positions count Unicode scalars and treat only line feed as a line break", () => {
  const tokens = lex("é😀\r\nx");
  assert.deepEqual(tokens[1].startPos, { line: 1, column: 2, offset: 1 });
  assert.deepEqual(tokens[1].endPos, { line: 1, column: 3, offset: 3 });
  assert.deepEqual(tokens[2].startPos, { line: 1, column: 3, offset: 3 });
  assert.deepEqual(tokens[2].endPos, { line: 2, column: 1, offset: 5 });
  assert.deepEqual(tokens[3].startPos, { line: 2, column: 1, offset: 5 });
  assert.deepEqual(tokens[3].endPos, { line: 2, column: 2, offset: 6 });
});
