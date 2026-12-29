import test from "node:test";
import assert from "node:assert/strict";
import {
  Context,
  ClosedHandleError,
  parse,
  parseStream,
  canonical,
  Limits,
  EncodeOptions,
} from "../src/index.mjs";
import { native } from "../src/native.mjs";
test("Context close and dispose are deterministic", () => {
  const context = new Context();
  context.close();
  context[Symbol.dispose]();
  assert.equal(context.closed, true);
});

test("native parsing and canonical encoding use the C ABI", () => {
  const document = parse("const answer = 42");
  assert.equal(canonical(document), "const answer = 42;\n");
  assert.throws(() => canonical(document, { maxOutputBytes: 1 }));
  assert.equal(document.value("answer").scalar.lexeme, "42");
  document.close();
  assert.throws(() => canonical(document), /closed/i);
});

test("stream parsing accepts iterable byte chunks", async () => {
  const document = await parseStream([
    new TextEncoder().encode("const "),
    new TextEncoder().encode("answer = 42"),
  ]);
  assert.equal(canonical(document), "const answer = 42;\n");
  document.close();
});

test("stream parsing splits large chunks and skips empty chunks", async () => {
  const payload = "x".repeat(64 * 1024);
  const source = new TextEncoder().encode(`const answer = "${payload}"`);
  const document = await parseStream([new Uint8Array(), source, new Uint8Array()]);
  assert.equal(document.value("answer").scalar, payload);
  document.close();
});

test("documents expose native value and schema handles that retain their owner", () => {
  const context = new Context();
  const document = parse("struct Item { value = 0 }; const item = Item{value = 42}", { context });
  const value = document.value("item");
  const schema = document.schema;
  assert.equal(document.closed, false);
  assert.equal(value.info.resolvedType.info.name, "Item");
  assert.equal(value.get("value").scalar.toSafeNumber(), 42);
  assert.equal(schema.findType("Item").fieldAt(0).info.name, "value");
  assert.equal(document.names.includes("item"), true);
  document.close();
  assert.equal(document.closed, true);
  assert.throws(() => value.get("value"), ClosedHandleError);
  assert.throws(() => schema.typeCount, ClosedHandleError);
  context.close();
});

test("Value exposes nested discriminated union paths", () => {
  const document = parse(
    [
      "type Strings = map<string>;",
      "type Numbers = map<number>;",
      "type Inner = Strings | Numbers;",
      "type Value = Inner | bool;",
      'const value: Value = {"$type": "Numbers", count: 7};',
    ].join("\n"),
  );
  const value = document.value("value");
  assert.deepEqual(
    Array.from({ length: Number(value.info.unionPathCount) }, (_, index) =>
      value.unionPathAt(index),
    ),
    ["Inner", "Numbers"],
  );
  document.close();
});

test("stream parsing retains its supplied context", async () => {
  const context = new Context();
  const document = await parseStream(["const answer = 42"], { context });
  context.close();
  assert.equal(document.value("answer").scalar.toSafeNumber(), 42);
  document.close();
});

test("native callback parsing rethrows the original callback exception", () => {
  const failure = new Error("read failed");
  assert.throws(
    () =>
      native.parseCallback(() => {
        throw failure;
      }),
    (error) => error === failure,
  );
});

test("encode options retain flags and enforce output limits", () => {
  const document = parse("const answer = 42");
  assert.throws(() => canonical(document, new EncodeOptions({ maxOutputBytes: 1 })));
  document.close();
});

test("parse limits and callback failures are propagated", async () => {
  assert.throws(() => parse("const answer = 42", { limits: new Limits({ max_input_bytes: 1 }) }));
  await assert.rejects(
    parseStream(["const answer = 42"], { limits: new Limits({ max_input_bytes: 1 }) }),
    (error) =>
      error.name === "DiagnosticError" &&
      error.diagnostics[0]?.code === 7002 &&
      error.diagnostics[0]?.codeName === "TLPS7002",
  );
  const failure = new Error("stream source failed");
  async function* brokenSource() {
    yield "const answer = ";
    throw failure;
  }
  await assert.rejects(parseStream(brokenSource()), (error) => error === failure);
});
