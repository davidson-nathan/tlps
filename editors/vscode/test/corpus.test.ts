import assert from "node:assert/strict";
import test from "node:test";
import "./vscode-mock";
import { convertDiagnostics } from "../src/diagnostics";
import { format } from "../src/format";
import { lex, reconstruct } from "../src/lexer";
import { parse, type SyntaxNode } from "../src/syntax";
import { fixtureSources, loadEngine } from "./helpers";

test("lexer exactly reconstructs every fixture source", async () => {
  const fixtures = await fixtureSources();
  assert.equal(fixtures.length, 142, "fixture corpus contains 142 sources");
  for (const fixture of fixtures) {
    assert.equal(reconstruct(lex(fixture.text)), fixture.text, fixture.path);
  }
});

test("formatter preserves corpus tokens and is idempotent", async () => {
  const fixtures = await fixtureSources();
  const significant = (source: string) => lex(source)
    .filter((token) => token.kind !== "EOF" && token.kind !== "WHITESPACE")
    .map((token) => [token.kind, token.text]);
  for (const fixture of fixtures) {
    const formatted = format(fixture.text);
    assert.deepEqual(significant(formatted), significant(fixture.text), fixture.path);
    assert.equal(format(formatted), formatted, fixture.path);
  }
});

test("every engine-rejected fixture has a diagnostic range within its source", async () => {
  const engine = await loadEngine();
  const fixtures = await fixtureSources();
  let rejected = 0;
  for (const fixture of fixtures) {
    try {
      const document = engine.parse(fixture.text);
      document.close();
    } catch (error) {
      rejected += 1;
      const diagnostics = (error as { diagnostics?: Parameters<typeof convertDiagnostics>[1] }).diagnostics ?? [];
      assert.ok(diagnostics.length > 0, `${fixture.path}: engine diagnostics missing`);
      for (const diagnostic of convertDiagnostics(fixture.text, diagnostics)) {
        assert.ok(diagnostic.range.start >= 0, fixture.path);
        assert.ok(diagnostic.range.end <= fixture.text.length, fixture.path);
        assert.ok(diagnostic.range.start <= diagnostic.range.end, fixture.path);
      }
    }
  }
  assert.ok(rejected > 0, "fixture corpus contains rejected documents");
});

test("parser reconstructs every fixture and agrees with the engine on accepted declarations", async () => {
  const engine = await loadEngine() as {
    parse(text: string): {
      close(): void;
      declarations: Array<{ info: { kind: number; name: string; reference?: unknown } }>;
    };
  };
  const fixtures = await fixtureSources();
  const kindNames: Record<number, string> = {
    1: "const-declaration",
    2: "struct-declaration",
    3: "type-declaration",
    4: "enum-declaration",
    5: "default-declaration",
  };
  for (const fixture of fixtures) {
    const tree = parse(fixture.text);
    assert.equal(tree.tokens.filter((token) => token.kind !== "EOF").map((token) => token.text).join(""), fixture.text, fixture.path);
    let document: ReturnType<typeof engine.parse> | undefined;
    try {
      document = engine.parse(fixture.text);
    } catch {
      continue;
    }
    try {
      const declarations = tree.root.children.filter((node) => node.kind.endsWith("-declaration"));
      assert.ok(!tree.root.error, `${fixture.path}: parser root has errors`);
      const names = declarations.map((node) => {
        const expectedKind = kindNames[document!.declarations[declarations.indexOf(node)]?.info.kind];
        assert.equal(node.kind, expectedKind, fixture.path);
        return [node.kind, firstIdentifier(node)] as const;
      });
      assert.deepEqual(names, document.declarations.map((declaration) =>
        [kindNames[declaration.info.kind], declaration.info.name]), fixture.path);
      assert.equal(hasIncompleteNode(tree.root), false, fixture.path);
      const syntaxReferences = declarations
        .filter((node) => node.kind === "const-declaration")
        .map(constReference)
        .filter((name): name is string => name !== undefined);
      const engineReferences = document.declarations
        .filter((declaration) => declaration.info.kind === 1 && declaration.info.reference !== undefined)
        .map((declaration) => typeof declaration.info.reference === "string"
          ? declaration.info.reference
          : (declaration.info.reference as { name?: string }).name)
        .filter((name): name is string => Boolean(name));
      assert.deepEqual(
        syntaxReferences.map((name) => resolveReference(name, declarations)),
        engineReferences,
        `${fixture.path}: constant references`,
      );
    } finally {
      document?.close();
    }
  }
});

test("parser terminates on deeply nested collections with an error node", () => {
  const source = `const value = ${"[".repeat(1000)}0${"]".repeat(1000)};`;
  const tree = parse(source);
  assert.equal(tree.tokens.filter((token) => token.kind !== "EOF").map((token) => token.text).join(""), source);
  assert.ok(hasErrorNode(tree.root));
});

function firstIdentifier(node: SyntaxNode): string | undefined {
  if (node.token?.kind === "IDENT") return node.token.text;
  for (const child of node.children) {
    const name = firstIdentifier(child);
    if (name !== undefined) return name;
  }
  return undefined;
}

function hasIncompleteNode(node: SyntaxNode): boolean {
  return node.synthetic || node.children.some(hasIncompleteNode);
}

function hasErrorNode(node: SyntaxNode): boolean {
  return node.error || node.children.some(hasErrorNode);
}

function constReference(node: SyntaxNode): string | undefined {
  const reference = node.children.find((child) => child.kind === "reference");
  return reference?.children[0]?.token?.kind === "IDENT" ? reference.children[0].token.text : undefined;
}

function resolveReference(name: string, declarations: SyntaxNode[], seen = new Set<string>()): string {
  if (seen.has(name)) return name;
  seen.add(name);
  const declaration = declarations.find((node) =>
    node.kind === "const-declaration" && node.children[1]?.token?.text === name);
  const reference = declaration && constReference(declaration);
  return reference ? resolveReference(reference, declarations, seen) : name;
}
