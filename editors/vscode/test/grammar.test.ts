import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";

const root = join(__dirname, "../..");
const grammar = JSON.parse(
  readFileSync(join(root, "syntaxes/tlps.tmLanguage.json"), "utf8"),
) as {
  scopeName: string;
  patterns: Array<{ include: string }>;
  repository: Record<
    string,
    { name?: string; match?: string; patterns?: Array<{ name?: string; match?: string }> }
  >;
};

function pattern(name: string): RegExp {
  const source = grammar.repository[name].match;
  assert.ok(source, `${name} has a match pattern`);
  return new RegExp(`^(?:${source})$`);
}

test("grammar registers every specification token class", () => {
  assert.equal(grammar.scopeName, "source.tlps");
  assert.deepEqual(
    grammar.patterns.map((entry) => entry.include),
    [
      "#comments",
      "#strings",
      "#numbers",
      "#keywords",
      "#constants",
      "#types",
      "#identifiers",
      "#punctuation",
    ],
  );
  for (const comment of grammar.repository.comments.patterns ?? []) {
    assert.ok(comment.name?.startsWith("comment."));
  }
  assert.ok(grammar.repository.strings.name?.startsWith("string."));
  assert.ok(grammar.repository.punctuation.name?.startsWith("punctuation."));
  assert.ok(pattern("keywords").test("struct"));
  assert.ok(pattern("constants").test("false"));
  assert.ok(pattern("types").test("optional"));
  assert.ok(pattern("identifiers").test("_field9"));
  assert.ok(pattern("numbers").test("-1_000.50e-1"));
});

test("grammar recognizes the eleven string escape forms", () => {
  const escape = new RegExp(
    `^(?:${grammar.repository.strings.patterns?.[0].match})$`,
  );
  for (const value of [
    '\\"',
    "\\\\",
    "\\/",
    "\\b",
    "\\f",
    "\\n",
    "\\r",
    "\\t",
    "\\x00",
    "\\u0000",
    "\\uD7FF",
    "\\U00000041",
  ]) {
    assert.ok(escape.test(value), value);
  }
});

test("number grammar accepts valid lexemes and rejects malformed forms", () => {
  const number = pattern("numbers");
  for (const value of ["0", "-0", "01", "1_000", "-1_000.50e-1", "0.5", "2E+3"]) {
    assert.ok(number.test(value), value);
  }
  for (const value of ["1.", ".5", "+1", "0x1", "1e", "1_", "1__0"]) {
    assert.equal(number.test(value), false, value);
  }
});
