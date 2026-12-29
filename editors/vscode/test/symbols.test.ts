import assert from "node:assert/strict";
import test from "node:test";
import "./vscode-mock";
import * as vscode from "vscode";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  TlpsDocumentSymbolProvider,
  TlpsFoldingRangeProvider,
  TlpsSelectionRangeProvider,
} from "../src/symbols";
import { TlpsSemanticTokensProvider } from "../src/semantic-tokens";

const root = resolve(__dirname, "../../../../");

async function documentFor(name: string): Promise<vscode.TextDocument> {
  const text = await readFile(resolve(root, `tests/fixtures/spec/valid/${name}.tlps`), "utf8");
  return vscode.workspace.openTextDocument({ language: "tlps", content: text });
}

function symbolNames(symbols: readonly vscode.DocumentSymbol[]): string[] {
  return symbols.flatMap((symbol) => [symbol.name, ...symbolNames(symbol.children)]);
}

function semanticClassifications(
  document: vscode.TextDocument,
  tokens: vscode.SemanticTokens,
): Array<[string, string, number]> {
  const types = ["variable", "property", "struct", "type", "enum", "enumMember"];
  const result: Array<[string, string, number]> = [];
  let line = 0;
  let character = 0;
  for (let index = 0; index < tokens.data.length; index += 5) {
    line += tokens.data[index];
    character = tokens.data[index] === 0 ? character + tokens.data[index + 1] : tokens.data[index + 1];
    const start = new vscode.Position(line, character);
    const end = start.translate(0, tokens.data[index + 2]);
    result.push([document.getText(new vscode.Range(start, end)), types[tokens.data[index + 3]], tokens.data[index + 4]]);
  }
  return result;
}

test("syntax providers classify fixture declarations and nested members", async () => {
  const symbols = new TlpsDocumentSymbolProvider();
  const fixtures: Array<[string, string[]]> = [
    ["struct-definitions", [
      "Empty", "Point", "x", "y", "Weapon", "name", "damage", "rarity", "Toggle", "enabled",
      "Maybe", "value", "ArrayDefaults", "items", "MapDefaults", "meta", "Stats", "health",
      "mana", "Player", "name", "stats",
    ]],
    ["aliases-unions-enums", ["Text", "Choice", "Mode", "dev", "prod", "label", "choice", "mode"]],
    ["references-and-default", ["base", "value", "label", "copy", "list"]],
    ["scalars-and-compounds", [
      "host", "port", "enabled", "disabled", "nothing", "ratio", "features", "server",
      "host", "port", "tls", "enabled", "cert", "default", "lib-a",
    ]],
  ];
  for (const [fixture, expected] of fixtures) {
    const document = await documentFor(fixture);
    assert.deepEqual(symbolNames(symbols.provideDocumentSymbols(document)), expected, fixture);
  }
});

test("folding ranges include multiline declarations, collections, and block comments", async () => {
  const provider = new TlpsFoldingRangeProvider();
  for (const fixture of ["struct-definitions", "aliases-unions-enums", "references-and-default"]) {
    assert.deepEqual(provider.provideFoldingRanges(await documentFor(fixture)), [], fixture);
  }
  const compound = await documentFor("scalars-and-compounds");
  assert.deepEqual(provider.provideFoldingRanges(compound).map(({ start, end, kind }) =>
    [start, end, kind]), [[8, 14, undefined]]);
});

test("selection ranges grow from syntax tokens to their enclosing declarations", async () => {
  const provider = new TlpsSelectionRangeProvider();
  for (const fixture of ["struct-definitions", "aliases-unions-enums",
    "references-and-default", "scalars-and-compounds"]) {
    const document = await documentFor(fixture);
    const firstDeclaration = document.getText().split("\n").find((line) =>
      /^(const|struct|type|enum|default)\b/.test(line.trim()))!;
    const declarationOffset = document.getText().indexOf(firstDeclaration);
    const position = document.positionAt(declarationOffset + firstDeclaration.indexOf(" ") + 1);
    const range = provider.provideSelectionRanges(document, [position])[0];
    const selected = [range];
    for (let current = range.parent; current; current = current.parent) selected.push(current);
    assert.ok(selected.some((item) => document.getText(item.range) === firstDeclaration), fixture);
  }
});

test("semantic tokens classify fixture declarations, references, and properties", async () => {
  const provider = new TlpsSemanticTokensProvider();
  const document = await documentFor("aliases-unions-enums");
  assert.deepEqual(semanticClassifications(document, provider.provideDocumentSemanticTokens(document)), [
    ["Text", "type", 1], ["string", "type", 0],
    ["Choice", "type", 1], ["string", "type", 0], ["int8", "type", 0],
    ["Mode", "enum", 1], ["string", "type", 0], ["dev", "enumMember", 1], ["prod", "enumMember", 1],
    ["label", "variable", 3], ["Text", "type", 0],
    ["choice", "variable", 3], ["Choice", "type", 0],
    ["mode", "variable", 3], ["Mode", "type", 0],
  ]);
  const references = await documentFor("references-and-default");
  assert.deepEqual(
    semanticClassifications(references, provider.provideDocumentSemanticTokens(references)),
    [
      ["base", "variable", 3], ["value", "property", 0], ["label", "property", 0],
      ["copy", "variable", 3], ["base", "variable", 0],
      ["list", "variable", 3], ["base", "variable", 0], ["copy", "variable", 0],
    ],
  );
  const compound = await documentFor("scalars-and-compounds");
  assert.deepEqual(
    semanticClassifications(compound, provider.provideDocumentSemanticTokens(compound)),
    [
      ["host", "variable", 3], ["port", "variable", 3], ["enabled", "variable", 3],
      ["disabled", "variable", 3], ["nothing", "variable", 3], ["ratio", "variable", 3],
      ["features", "variable", 3], ["server", "variable", 3], ["host", "property", 0],
      ["port", "property", 0], ["tls", "property", 0], ["enabled", "property", 0],
      ["cert", "property", 0], ["default", "property", 0], ["lib-a", "property", 0],
    ],
  );
});
