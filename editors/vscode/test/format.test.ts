import assert from "node:assert/strict";
import test from "node:test";
import "./vscode-mock";
import { format } from "../src/format";
import { lex } from "../src/lexer";

test("formatter applies stable declaration and collection layout", () => {
  const source = "struct Point{x:i32 y=2;}const point=Point{x=1,y=2};";
  const formatted = [
    "struct Point {",
    "  x: i32",
    "  y = 2;",
    "}",
    "",
    "const point = Point {",
    "  x = 1,",
    "  y = 2",
    "};",
    "",
  ].join("\n");
  assert.equal(format(source), formatted);
  assert.equal(format(formatted), formatted);
});

test("formatter preserves comments and every non-whitespace token", () => {
  const source = "/* header */const value={key:1,// retained\nother:2};";
  const formatted = format(source);
  const tokenTexts = (text: string) => lex(text)
    .filter((token) => token.kind !== "EOF" && token.kind !== "WHITESPACE")
    .map((token) => [token.kind, token.text]);
  assert.deepEqual(tokenTexts(formatted), tokenTexts(source));
  assert.match(formatted, /\/\* header \*\//);
  assert.match(formatted, /\/\/ retained/);
  assert.equal(format(formatted), formatted);
});

test("formatter leaves syntactically incomplete documents unchanged", () => {
  const source = "struct Point { x = ;";
  assert.equal(format(source), source);
});
