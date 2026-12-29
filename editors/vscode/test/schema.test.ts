import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Worker } from "node:worker_threads";
import test from "node:test";
import { expectedTypeAt, mergeSchemaSnapshot, schemaSlice, type SchemaSnapshot } from "../src/schema";
import { parse } from "../src/syntax";

interface WorkerMessage {
  type: string;
  id?: number;
  message?: string;
  snapshot?: {
    schema?: SchemaSnapshot;
    schemaOrigin?: "document" | "slice";
    diagnostics: unknown[];
  };
}

test("worker schema snapshots match the binding for canonical and valid fixtures", async () => {
  const root = resolve(__dirname, "../../../../");
  const bindingPath = pathToFileURL(resolve(root, "bindings/javascript/src/index.mjs")).href;
  const binding = await import(bindingPath);
  const worker = await readyWorker();
  try {
    for (const group of ["canonical", "valid"]) {
      const directory = resolve(root, "tests/fixtures/spec", group);
      for (const name of (await readdir(directory)).filter((file) => file.endsWith(".tlps")).sort()) {
        const source = await readFile(resolve(directory, name), "utf8");
        const document = binding.parse(source);
        let result: WorkerMessage;
        try {
          result = await analyze(worker, source, schemaSlice(parse(source)));
          assert.equal(result.snapshot?.schemaOrigin, "document", `${group}/${name}`);
          assert.deepEqual(
            result.snapshot?.schema,
            referenceSchema(document.schema, document.declarations),
            `${group}/${name}`,
          );
        } finally {
          document.close();
        }
      }
    }
  } finally {
    await worker.terminate();
  }
});

test("worker uses a schema slice when document data is invalid and reports absent slices", async () => {
  const worker = await readyWorker();
  try {
    const source = "struct Point { x: i32 }\nconst broken = ;";
    const recovered = await analyze(worker, source, "struct Point { x: int32 }");
    assert.equal(recovered.snapshot?.schemaOrigin, "slice");
    const namedTypes = recovered.snapshot?.schema?.types.filter((type) => type.name) ?? [];
    assert.deepEqual(namedTypes.map((type) => type.name), ["Point"]);
    assert.equal(namedTypes[0]?.fields.find((field) => field.name === "x")?.type, "int32");
    const stale = await analyze(worker, source, "struct Point { x: ");
    assert.equal(stale.snapshot?.schema, undefined);
    assert.equal(stale.snapshot?.schemaOrigin, undefined);
  } finally {
    await worker.terminate();
  }
});

test("schema origins retain snapshots as stale only when no new schema parses", () => {
  const previous: SchemaSnapshot = { types: [{
    kind: "struct",
    name: "Point",
    label: "Point",
    fields: [],
    members: [],
    branches: [],
    branchLabels: [],
    requiresDiscriminator: false,
  }] };
  assert.equal(mergeSchemaSnapshot({ schema: previous }, undefined, undefined).schemaOrigin, "stale");
  assert.deepEqual(mergeSchemaSnapshot({ schema: previous }, undefined, undefined).schema, previous);
  assert.equal(mergeSchemaSnapshot(undefined, undefined, undefined).schema, undefined);
  assert.equal(mergeSchemaSnapshot({ schema: previous }, previous, "slice").schemaOrigin, "slice");
});

test("expectedTypeAt resolves declarations and nested typed positions", () => {
  const source = [
    "enum Mode: string { Fast = \"fast\" }",
    "type Count = i32",
    "struct Point { x: Count; maybe: optional<string>; defaulted: i32 = 7 }",
    "const point: Point = Point{ x = 1, maybe = \"x\" }",
    "const values: array<Count> = [1]",
    "const lookup: map<string, Point> = { \"p\": Point{ x = 1 } }",
    "const pair: tuple<string, Count> = [\"x\", 2]",
    "const choice: Mode = \"fast\"",
    "type Shape = Point | Circle",
    "const shape: Shape = Point{ x = 1 }",
  ].join("\n");
  const schema: SchemaSnapshot = {
    types: [
      { kind: "enum", name: "Mode", label: "Mode", fields: [], members: [{ name: "Fast" }],
        branches: [], branchLabels: [], requiresDiscriminator: false },
      { kind: "alias", name: "Count", label: "i32", fields: [], members: [],
        branches: [], branchLabels: [], requiresDiscriminator: false },
      { kind: "struct", name: "Point", label: "Point", fields: [
        { name: "x", type: "Count", required: true, optional: false, hasDefault: false },
        { name: "maybe", type: "optional<string>", required: false, optional: true, hasDefault: false },
      ], members: [], branches: [], branchLabels: [], requiresDiscriminator: false },
      { kind: "union", name: "Shape", label: "Point | Circle", fields: [], members: [],
        branches: ["Point", "Circle"], branchLabels: ["Point", "Circle"], requiresDiscriminator: false },
    ],
  };
  const tree = parse(source);
  const at = (marker: string) => {
    const index = source.indexOf(marker);
    assert.notEqual(index, -1);
    return expectedTypeAt(tree, schema, index);
  };
  const atLast = (marker: string) => {
    const index = source.lastIndexOf(marker);
    assert.notEqual(index, -1);
    return expectedTypeAt(tree, schema, index);
  };
  assert.equal(at("Point{"), "Point");
  assert.equal(expectedTypeAt(tree, schema, source.indexOf("= 7") + 2), "i32");
  assert.equal(at("x = 1"), "i32");
  assert.equal(at('maybe = "x"'), "string");
  assert.equal(expectedTypeAt(tree, schema, source.lastIndexOf("[1]") + 1), "i32");
  const mapValueOffset = source.indexOf("Point{", source.indexOf('"p":'));
  assert.equal(expectedTypeAt(tree, schema, mapValueOffset), "Point");
  assert.equal(atLast("2]"), "i32");
  assert.equal(atLast('"fast"'), "Mode");
  assert.equal(atLast("Point{"), "Point | Circle");
});

test("malformed optional constructors do not throw while resolving provider types", () => {
  const source = "struct Broken { value: optional<> }\nconst item = Broken{value = null}";
  const tree = parse(source);
  assert.doesNotThrow(() => expectedTypeAt(tree, undefined, source.indexOf("null")));
});

async function readyWorker(): Promise<Worker> {
  const worker = new Worker(resolve(__dirname, "../../out/engine-worker.js"));
  try {
    const message = await nextMessage(worker, (item) => item.type === "ready" || item.type === "unavailable");
    assert.equal(message.type, "ready", String(message.message ?? ""));
    return worker;
  } catch (error) {
    await worker.terminate();
    throw error;
  }
}

async function analyze(worker: Worker, text: string, slice: string): Promise<WorkerMessage> {
  const id = Math.floor(Math.random() * 1_000_000_000);
  worker.postMessage({ type: "analyze", id, text, schemaSlice: slice });
  return nextMessage(worker, (message) => message.type === "result" && message.id === id);
}

function nextMessage(worker: Worker, predicate: (message: WorkerMessage) => boolean): Promise<WorkerMessage> {
  return new Promise((resolveMessage, reject) => {
    const timeout = setTimeout(() => {
      worker.off("message", listener);
      reject(new Error("worker response timed out"));
    }, 10_000);
    const listener = (message: WorkerMessage) => {
      if (!predicate(message)) return;
      clearTimeout(timeout);
      worker.off("message", listener);
      resolveMessage(message);
    };
    worker.on("message", listener);
  });
}

function referenceSchema(schema: any, declarations: Array<{ info: any }>): SchemaSnapshot {
  return {
    types: Array.from({ length: schema.typeCount }, (_, index) => {
      const type = schema.typeAt(index);
      const info = type.info;
      const kind = new Map([[20, "alias"], [21, "enum"], [22, "struct"], [23, "union"]]).get(info.kind) ?? "builtin";
      const fields = Array.from({ length: info.kind === 22 ? type.fieldCount : 0 }, (_, fieldIndex) => {
        const field = type.fieldAt(fieldIndex).info;
        return {
          name: field.name,
          type: displayType(field.type),
          required: field.required,
          optional: field.optional,
          hasDefault: field.hasDefault,
          ...(field.defaultValue ? { defaultValue: referenceLiteral(field.defaultValue) } : {}),
        };
      });
      const union = info.kind === 23 ? type.unionInfo : {};
      return {
        kind,
        name: info.name,
        label: displayType(type),
        fields,
        members: Array.from({ length: info.kind === 21 ? type.enumMemberCount : 0 }, (_, memberIndex) => {
          const member = type.enumMemberAt(memberIndex).info;
          return { name: member.name, value: member.value ? member.value.toJS({ numbers: "string" }) : undefined,
            literal: member.value ? referenceLiteral(member.value) : undefined };
        }),
        branches: info.branches.map(displayType),
        branchLabels: info.branches.flatMap(unionLabels),
        requiresDiscriminator: Boolean(union.requiresDiscriminator),
        discriminatorKey: union.discriminatorKey ?? undefined,
      };
    }),
    valueFacts: declarations.map(({ info }) => ({
      name: String(info.name ?? ""),
      declaredType: info.declaredType ? displayType(info.declaredType) : undefined,
      resolvedType: info.resolvedType ? displayType(info.resolvedType) : undefined,
      enumName: info.value?.info?.enumName,
      enumMember: info.value?.info?.enumMember,
    })),
  };
}

function displayType(type: any): string {
  const info = type.info;
  if (info.name) return info.name;
  const constructor = new Map([[16, "array"], [17, "map"], [18, "tuple"], [19, "optional"]]).get(info.kind);
  if (constructor) return `${constructor}<${info.arguments.map(displayType).join(", ")}>`;
  if (info.kind === 23) return info.branches.map(displayType).join(" | ");
  if (info.kind === 20 && info.underlying) return displayType(info.underlying);
  return info.canonical;
}

function unionLabels(type: any): string[] {
  const info = type.info;
  if (info.kind === 20 && info.underlying) return unionLabels(info.underlying);
  if (info.kind === 23) return info.branches.flatMap(unionLabels);
  return info.name ? [info.name] : [];
}

function plain(value: any): any {
  if (value === null || ["string", "number", "boolean", "bigint"].includes(typeof value)) return value;
  if (Array.isArray(value)) return value.map(plain);
  if (!value || typeof value !== "object") return undefined;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const child = value[key];
    if (typeof child !== "function" && key !== "_handle" && key !== "_owner") result[key] = plain(child);
  }
  return result;
}

function referenceLiteral(value: any): string | undefined {
  const category = value.info.category;
  if (category === 4) return value.scalar.canonical();
  if (category === 5) return `[${value.children.map((child: any) => referenceLiteral(child)).join(", ")}]`;
  if (category === 6) return `{${value.keys.map((key: string) =>
    `${JSON.stringify(key)}: ${referenceLiteral(value.get(key))}`).join(", ")}}`;
  return JSON.stringify(value.scalar);
}
