import assert from "node:assert/strict";
import test from "node:test";
import { leaves, parse, type SyntaxNode } from "../src/syntax";

function nodes(tree: ReturnType<typeof parse>, kind: SyntaxNode["kind"]): SyntaxNode[] {
  const result: SyntaxNode[] = [];
  const visit = (node: SyntaxNode) => {
    if (node.kind === kind) result.push(node);
    node.children.forEach(visit);
  };
  visit(tree.root);
  return result;
}

function containsError(node: SyntaxNode): boolean {
  return node.error || node.synthetic || node.children.some(containsError);
}

test("parser represents all declaration, type, and value productions", () => {
  const tree = parse(`
    const item: tuple<string, optional<number>,> = [null, true, false, "text", -2, Source, {key: 1}, Point!{x = 1}, Point{x = 2}];
    struct Point { x: number = 0 y = 1; }
    type Choice = array<string> | map<number> | tuple<string, number> | optional<Point> | null;
    enum Color: string { Red = "red" Blue = "blue"; }
    default item;
  `);
  assert.deepEqual(nodes(tree, "const-declaration").length, 1);
  assert.deepEqual(nodes(tree, "struct-declaration").length, 1);
  assert.deepEqual(nodes(tree, "struct-field").length, 2);
  assert.deepEqual(nodes(tree, "type-declaration").length, 1);
  assert.deepEqual(nodes(tree, "type-constructor").length, 6);
  assert.deepEqual(nodes(tree, "union-type").length, 1);
  assert.deepEqual(nodes(tree, "enum-declaration").length, 1);
  assert.deepEqual(nodes(tree, "enum-member").length, 2);
  assert.deepEqual(nodes(tree, "default-declaration").length, 1);
  assert.ok(nodes(tree, "array-value").length >= 1);
  assert.ok(nodes(tree, "object-value").length >= 1);
  assert.equal(nodes(tree, "struct-value").length, 1);
  assert.equal(nodes(tree, "forced-instantiation").length, 1);
  assert.equal(nodes(tree, "object-entry").length, 1);
  assert.equal(nodes(tree, "struct-entry").length, 2);
  assert.ok(nodes(tree, "scalar-value").length >= 8);
  assert.ok(nodes(tree, "reference").length >= 1);
  assert.equal(containsError(tree.root), false);
});

test("parser marks missing declarations, collection closures, and values", () => {
  for (const source of ["struct Point {", "const value = [1, {x: 2}", "const value = ;"]) {
    const tree = parse(source);
    assert.ok(containsError(tree.root), source);
    assert.equal(leaves(tree).map((token) => token.text).join(""), source);
  }
  const incomplete = parse("type Maybe = optional<");
  assert.ok(nodes(incomplete, "type-declaration")[0].error);
  assert.ok(containsSynthetic(nodes(incomplete, "type-declaration")[0]));
});

function containsSynthetic(node: SyntaxNode): boolean {
  return node.synthetic || node.children.some(containsSynthetic);
}

test("type constructors are parsed structurally while other identifiers remain names", () => {
  const tree = parse("type Values = array<string> | tuple<i32, optional<Value>> | Custom");
  assert.equal(nodes(tree, "type-constructor").length, 3);
  assert.equal(nodes(tree, "type-name").length, 4);
  assert.equal(containsError(tree.root), false);
});

test("deeply nested type constructors return an error tree without overflowing", () => {
  const source = `type Deep = ${"optional<".repeat(2_000)}string${">".repeat(2_000)}`;
  const tree = parse(source);
  assert.ok(containsError(tree.root));
  assert.equal(leaves(tree).map((token) => token.text).join(""), source);
});

test("lexer errors remain represented as parser error nodes", () => {
  const tree = parse("const value = @;");
  assert.ok(nodes(tree, "error").some((node) => node.token?.text === "@"));
  assert.equal(leaves(tree).map((token) => token.text).join(""), "const value = @;");
});
