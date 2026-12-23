import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, canonical } from "../src/index.mjs";

const root = resolve(fileURLToPath(new URL("../../../tests/fixtures/spec", import.meta.url)));
const groups = ["valid", "invalid", "canonical", "limits"] as const;
const categoryCodes: Record<string, number> = {
  "ambiguous-type": 6008, bom: 1002, "default-not-final": 4004, "default-target": 4004,
  "discriminator-mismatch": 6009, "duplicate-declaration": 3001, "duplicate-field": 3002,
  "duplicate-key": 3003, "duplicate-union-branch": 3005, "empty-inference": 5002,
  "enum-value-mismatch": 6006, "forward-reference": 4003, "invalid-discriminator": 6009,
  "invalid-number": 1014, "invalid-numeric-escape": 1011, "invalid-optional": 6010,
  "invalid-optional-default": 6010, "missing-required-field": 6004,
  "non-scalar-escape": 1012, "numeric-range": 6002, "reserved-name": 4005,
  "resource-limit": 7001, "struct-const-conflict": 3006, "type-arity": 5003,
  "type-mismatch": 6001, "unknown-discriminator": 6009, "unknown-field": 2004,
  "unknown-struct": 4002, "unknown-type": 4001, "unescaped-control": 1007,
  "unterminated-comment": 1006, "unterminated-string": 1005, "unknown-escape": 1013,
};
const typeKinds = new Map([[20, "alias"], [22, "struct"], [21, "enum"], [23, "union"]]);
const declarationKinds = new Map([[1, "const"], [2, "struct"], [3, "type"], [4, "enum"], [5, "default"]]);
const valueCategories = new Map([[1, "null"], [2, "bool"], [3, "string"], [4, "number"], [5, "array"], [6, "object"]]);
const phaseNames = new Map([[1, "lexical"], [2, "syntax"], [3, "resolution"], [4, "inference"], [5, "validation"], [6, "conversion"], [7, "encoding"]]);

function typeDisplay(type: any, depth = 0): string {
  assert.ok(type && depth <= 64, "invalid or excessively nested type");
  const info = type.info;
  if (info.name) return info.name;
  if ([16, 17, 18, 19].includes(info.kind))
    return `${new Map([[16, "array"], [17, "map"], [18, "tuple"], [19, "optional"]]).get(info.kind)}<${info.arguments.map((item: any) => typeDisplay(item, depth + 1)).join(", ")}>`;
  if (info.kind === 23) return info.branches.map((item: any) => typeDisplay(item, depth + 1)).join(" | ");
  if (info.kind === 20 && info.underlying) return typeDisplay(info.underlying, depth + 1);
  return info.canonical;
}

function typeName(type: any): string { return type.info.name || type.info.canonical; }
function unionLabels(type: any): string[] {
  const info = type.info;
  if (info.kind === 20 && info.underlying?.info.kind === 23) return unionLabels(info.underlying);
  if (info.kind === 23) return info.branches.flatMap(unionLabels);
  return info.name ? [info.name] : [];
}

function valueJSON(value: any, inline = false, includeDeclared = true, depth = 0, source = ""): Record<string, any> {
  assert.ok(depth <= 256, "value nesting exceeds semantic record limit");
  const info = value.info;
  const category = valueCategories.get(info.category);
  assert.ok(category, `unknown value category ${info.category}`);
  const result: Record<string, any> = { category };
  if (!inline || ["null", "array", "object"].includes(category!))
    result.type = info.resolvedType ? typeDisplay(info.resolvedType) : category;
  if (info.declaredType && !inline && (includeDeclared || info.declaredType.info.kind >= 6 && info.declaredType.info.kind <= 21))
    result.declared_type = typeDisplay(info.declaredType);
  if (category === "bool" || category === "string") result.value = value.scalar;
  if (category === "number") {
    result.lexeme = value.scalar.lexeme;
    result.canonical = value.scalar.canonical();
  }
  if (category === "object") result.keys = value.keys;
  if (category === "array") {
    result.length = value.length;
    if ([16, 17].includes(info.resolvedType?.info.kind)) result.mixed = Boolean(info.resolvedType.info.flags & 1);
  }
  if (info.enumName) Object.assign(result, { enum: info.enumName, member: info.enumMember });
  if (info.reference) result.reference = info.reference;
  if (info.origin) result.origin = info.origin;
  if (category === "object" && info.structName) {
    result.struct = info.structName;
    if (!info.reference) {
      result.forced = Boolean(info.flags & 4);
      result.absent_fields = value.absentFields;
    }
  } else if (category === "object" && info.resolvedType && [17, 20].includes(info.resolvedType.info.kind)) {
    result.mixed = Boolean(info.resolvedType.info.flags & 1);
  }
  if (category === "object" && info.unionBranch) {
    result.dynamic_type = typeDisplay(info.dynamicType);
    result.union_branch = info.unionBranch;
    if (info.unionDiscriminator) {
      result.selected_branch = typeName(info.dynamicType);
      result.union_path = Array.from({ length: Number(info.unionPathCount) }, (_, i) => value.unionPathAt(i));
      result.discriminator = info.unionDiscriminator;
      result.contract_version = "v0.4.0";
      result.discriminator_key = info.unionDiscriminatorKey;
      const before = new TextEncoder().encode(source).slice(0, Number(info.discriminatorOffset));
      const lines = new TextDecoder().decode(before).split("\n");
      result.discriminator_position = { line: lines.length, column: [...lines.at(-1)!].length + 1, offset: Number(info.discriminatorOffset) };
    }
  } else if (info.dynamicType && info.unionBranch) {
    result.dynamic_type = typeDisplay(info.dynamicType);
    result.union_branch = info.unionBranch;
  }
  if (info.flags & 8) result.extra = true;
  return result;
}

function semanticRecords(document: any): { kind: string; path: string; data: Record<string, any> }[] {
  const records = [{ kind: "document", path: "", data: {
    version: "v0.3.0", root_kind: "object", constants: document.names, default: document.defaultName,
  } }];
  const schema = document.schema;
  for (let i = 0; i < schema.typeCount; i++) {
    const type = schema.typeAt(i);
    const info = type.info;
    const kind = typeKinds.get(info.kind);
    if (!kind) continue;
    const name = info.name;
    const path = `/types/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`;
    const data: Record<string, any> = { kind, name };
    if (kind === "alias" || kind === "enum") data.underlying = typeDisplay(info.underlying);
    data.identity = info.identity;
    if (kind === "struct") data.fields = Array.from({ length: type.fieldCount }, (_, j) => type.fieldAt(j).info.name);
    if (kind === "enum") data.members = Array.from({ length: type.enumMemberCount }, (_, j) => type.enumMemberAt(j).info.name);
    if (kind === "union") {
      data.branches = info.branches.map(typeDisplay);
      const union = type.unionInfo;
      if (union.requiresDiscriminator) Object.assign(data, {
        contract_version: "v0.4.0", discriminator_required: true,
        discriminator_key: union.discriminatorKey, branch_labels: info.branches.flatMap(unionLabels),
      });
    }
    records.push({ kind: "schema", path, data });
    if (kind === "struct") for (let j = 0; j < type.fieldCount; j++) {
      const field = type.fieldAt(j).info;
      records.push({ kind: "field", path: `${path}/fields/${field.name}`, data: {
        name: field.name, type: typeDisplay(field.type), required: field.required,
        optional: field.optional, has_default: field.hasDefault,
        ...(field.hasDefault ? { default: valueJSON(field.defaultValue, true) } : {}),
      } });
    }
    if (kind === "enum") for (let j = 0; j < type.enumMemberCount; j++) {
      const member = type.enumMemberAt(j).info;
      records.push({ kind: "enum-member", path: `${path}/members/${j}`,
        data: { name: member.name, value: valueJSON(member.value, true) } });
    }
  }
  for (const declaration of document.declarations) {
    const info = declaration.info;
    const kind = declarationKinds.get(info.kind);
    const data: Record<string, any> = { index: Number(info.index), kind, name: info.name };
    if (info.declaredType) data.declared_type = typeDisplay(info.declaredType);
    else if (kind !== "default") data.declared_type = null;
    if (info.resolvedType) data.inferred_type = typeDisplay(info.resolvedType);
    else if (kind !== "default") data.inferred_type = null;
    data.dependencies = Array.from({ length: Number(info.dependencyCount) }, (_, i) => declaration.dependencyAt(i));
    if (info.reference && kind === "const") data.reference = info.reference;
    const valuePath = kind === "const" && info.value ? `/values/${info.name.replaceAll("~", "~0").replaceAll("/", "~1")}` : null;
    if (valuePath) data.value_path = valuePath;
    records.push({ kind: "declaration", path: `/declarations/${Number(info.index)}`, data });
    if (valuePath) appendValueRecords(records, info.value, valuePath, 0, document.source);
  }
  return records;
}

function escapePathSegment(segment: string): string {
  return segment.replace(/[~\/\u0000-\u001f]/g, character => {
    if (character === "~") return "~0";
    if (character === "/") return "~1";
    return `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
}

function appendValueRecords(records: { kind: string; path: string; data: Record<string, any> }[],
  value: any, path: string, depth = 0, source = ""): void {
  const info = value.info;
  records.push({ kind: "value", path, data: valueJSON(value, false,
    depth === 0 || Boolean(info.declaredType && info.declaredType.info.kind >= 6 && info.declaredType.info.kind <= 21), depth, source) });
  if (![5, 6].includes(info.category) || (info.reference && (depth !== 0 || info.structName))) return;
  for (let i = 0; i < value.length; i++) {
    const key = info.category === 5 ? String(i) : value.keys[i];
    const childPath = info.category === 5 ? `${path}/${key}` : `${path}/${escapePathSegment(key)}`;
    appendValueRecords(records, info.category === 5 ? value.at(i) : value.get(key), childPath, depth + 1, source);
  }
}

test("object-key path segments escape only the specified characters", () => {
  assert.equal(escapePathSegment("/~"), "~1~0");
  assert.equal(
    escapePathSegment(Array.from({ length: 0x20 }, (_, code) => String.fromCharCode(code)).join("")),
    Array.from({ length: 0x20 }, (_, code) => `\\u${code.toString(16).padStart(4, "0")}`).join(""),
  );
  assert.equal(escapePathSegment("\\"), "\\");
  assert.equal(escapePathSegment("\""), "\"");
});

function compareRecords(actual: ReturnType<typeof semanticRecords>, expected: ReturnType<typeof semanticRecords>, source: string): void {
  assert.equal(actual.length, expected.length, `${source}: semantic record count`);
  for (let i = 0; i < expected.length; i++) {
    assert.equal(actual[i].kind, expected[i].kind, `${source}: record ${i} kind`);
    assert.equal(actual[i].path, expected[i].path, `${source}: record ${i} path`);
    assert.deepEqual(actual[i].data, expected[i].data, `${source}: record ${i} data`);
  }
}

test("all shared specification fixtures execute through the TypeScript API", async () => {
  let total = 0;
  for (const group of groups) {
    const directory = resolve(root, group);
    const names = await readdir(directory);
    const sources = names.filter(name => name.endsWith(".tlps")).sort();
    assert.ok(sources.length, `${group}: fixture group is empty`);
    total += sources.length;
    for (const name of sources) {
      const stem = name.slice(0, -5);
      const source = await readFile(resolve(directory, name), "utf8");
      const limits = group === "limits"
        ? Object.fromEntries((await readFile(resolve(directory, `${stem}.limits`), "utf8"))
          .split(/\r?\n/).filter(Boolean).map(line => {
            const index = line.indexOf("=");
            assert.ok(index > 0, `${group}/${stem}: malformed limit`);
            const key = line.slice(0, index);
            const value = line.slice(index + 1);
            assert.match(key, /^max_[a-z_]+$/);
            assert.match(value, /^\d+$/);
            return [key, Number(value)];
          }))
        : undefined;
      const options = limits ? { limits } : undefined;
      const invalid = group === "invalid" ||
        group === "limits" && names.includes(`${stem}.expected.error`);
      if (invalid) {
        const expected = new Map((await readFile(resolve(directory, `${stem}.expected.error`), "utf8"))
          .split(/\r?\n/).filter(Boolean).map(line => {
            const index = line.indexOf("=");
            assert.ok(index > 0, `${group}/${stem}: malformed diagnostic expectation`);
            return [line.slice(0, index), line.slice(index + 1)];
          }));
        for (const required of ["category", "offset", "line", "column"])
          assert.ok(expected.has(required), `${group}/${stem}: missing ${required}`);
        const allowed = new Set(["category", "offset", "line", "column", "code", "severity", "phase",
          "origin", "end_offset", "end_line", "end_column", "path", "cause", "related"]);
        for (const key of expected.keys())
          assert.ok(allowed.has(key), `${group}/${stem}: unknown diagnostic field ${key}`);
        assert.equal(expected.has("end_offset"),
          expected.has("end_line") && expected.has("end_column"), `${group}/${stem}: incomplete end position`);
        let caught: unknown;
        try { parse(source, options); } catch (error) { caught = error; }
        assert.ok(caught, `${group}/${stem}: expected parse failure`);
        assert.notEqual((caught as { status?: number }).status, 0, `${group}/${stem}: nonzero parse status`);
        const diagnostic = (caught as { diagnostics?: readonly Record<string, any>[] }).diagnostics?.[0];
        assert.ok(diagnostic, `${group}/${stem}: diagnostics missing`);
        const categoryCode = categoryCodes[expected.get("category")!];
        if (categoryCode !== undefined && expected.get("category") === "resource-limit" && !expected.has("code"))
          assert.ok(diagnostic.code >= 7001 && diagnostic.code <= 7008,
            `${group}/${stem}: resource-limit diagnostic code`);
        else if (categoryCode !== undefined && !expected.has("code"))
          assert.equal(diagnostic.code, categoryCode, `${group}/${stem}: category diagnostic code`);
        const actual: Record<string, unknown> = {
          offset: String(diagnostic.offset),
          line: String(diagnostic.line),
          column: String(diagnostic.column),
          code: diagnostic.codeName,
          severity: "error",
          phase: phaseNames.get(diagnostic.phase),
          origin: diagnostic.origin,
          end_offset: String(diagnostic.endOffset),
          end_line: String(diagnostic.endLine),
          end_column: String(diagnostic.endColumn),
          path: diagnostic.path,
          related: JSON.stringify(diagnostic.related.map((span: Record<string, any>) => ({
            offset: Number(span.offset), end_offset: Number(span.endOffset), line: span.line,
            column: span.column, end_line: span.endLine, end_column: span.endColumn, label: span.label,
          }))),
        };
        for (const [key, value] of expected) {
          if (key === "category" || key === "cause") continue;
          if (key === "related")
            assert.deepEqual(JSON.parse(actual[key] as string), JSON.parse(value), `${group}/${stem}: ${key}`);
          else assert.equal(actual[key], value, `${group}/${stem}: ${key}`);
        }
        continue;
      }
      const document = parse(source, options);
      try {
        assert.ok(document.root);
        const semantic = (await readFile(resolve(directory, `${stem}.expected.values`), "utf8"))
          .split(/\r?\n/).filter(Boolean).map(line => {
            const columns = line.split("\t");
            assert.equal(columns.length, 3, `${group}/${stem}: malformed semantic record`);
            return { kind: columns[0], path: columns[1], data: JSON.parse(columns[2]) as Record<string, unknown> };
          });
        compareRecords(semanticRecords(document), semantic, `${group}/${stem}`);
        if (group === "canonical") {
          const expected = await readFile(resolve(directory, `${stem}.expected.output`), "utf8");
          assert.equal(canonical(document), expected, `${group}/${stem}`);
        }
      } finally { document.close(); }
    }
  }
  assert.equal(total, 131);
});
