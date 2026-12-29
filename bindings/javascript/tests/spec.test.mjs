import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
const api =
  process.env.TLPS_TEST_WASM === "1"
    ? await import("../wasm-dist/index.mjs")
    : await import("../src/index.mjs");
if (process.env.TLPS_TEST_WASM === "1") {
  await api.init({
    wasmBinary: await readFile(new URL("../wasm-dist/binding.wasm", import.meta.url)),
  });
}
const { parse, canonical } = api;

const root = resolve(fileURLToPath(new URL("../../../tests/fixtures/spec", import.meta.url)));
const groups = ["valid", "invalid", "canonical", "limits"];
const suffixes = [".expected.values", ".expected.error", ".expected.output", ".limits"];
const categoryCodes = {
  "ambiguous-type": 6008,
  bom: 1002,
  "default-not-final": 4004,
  "default-target": 4004,
  "discriminator-mismatch": 6009,
  "duplicate-declaration": 3001,
  "duplicate-field": 3002,
  "duplicate-key": 3003,
  "duplicate-union-branch": 3005,
  "empty-inference": 5002,
  "enum-value-mismatch": 6006,
  "forward-reference": 4003,
  "invalid-discriminator": 6009,
  "invalid-number": 1014,
  "invalid-numeric-escape": 1011,
  "invalid-optional": 6010,
  "invalid-optional-default": 6010,
  "missing-required-field": 6004,
  "non-scalar-escape": 1012,
  "numeric-range": 6002,
  "reserved-name": 4005,
  "resource-limit": 7001,
  "struct-const-conflict": 3006,
  "type-arity": 5003,
  "type-mismatch": 6001,
  "unknown-discriminator": 6009,
  "unknown-field": 2004,
  "unknown-struct": 4002,
  "unknown-type": 4001,
  "unescaped-control": 1007,
  "unterminated-comment": 1006,
  "unterminated-string": 1005,
  "unknown-escape": 1013,
};
const typeKinds = new Map([
  [20, "alias"],
  [22, "struct"],
  [21, "enum"],
  [23, "union"],
]);
const declarationKinds = new Map([
  [1, "const"],
  [2, "struct"],
  [3, "type"],
  [4, "enum"],
  [5, "default"],
]);
const valueCategories = new Map([
  [1, "null"],
  [2, "bool"],
  [3, "string"],
  [4, "number"],
  [5, "array"],
  [6, "object"],
]);

function discover(group, names) {
  const sources = new Set(
    names.filter((name) => name.endsWith(".tlps")).map((name) => name.slice(0, -5)),
  );
  const companions = new Map();
  for (const name of names) {
    if (name.endsWith(".tlps")) continue;
    const suffix = suffixes.find((item) => name.endsWith(item));
    assert.ok(suffix, `${group}: unsupported fixture file ${name}`);
    const stem = name.slice(0, -suffix.length);
    assert.ok(sources.has(stem), `${group}: orphan fixture companion ${name}`);
    const set = companions.get(stem) ?? new Set();
    assert.ok(!set.has(suffix), `${group}: duplicate companion ${name}`);
    set.add(suffix);
    companions.set(stem, set);
  }
  assert.ok(sources.size, `${group}: empty fixture group`);
  for (const stem of sources) {
    const got = companions.get(stem) ?? new Set();
    const wanted =
      group === "valid"
        ? [".expected.values"]
        : group === "invalid"
          ? [".expected.error"]
          : group === "canonical"
            ? [".expected.values", ".expected.output"]
            : [
                ".limits",
                ...([...got].includes(".expected.error")
                  ? [".expected.error"]
                  : [".expected.values"]),
              ];
    assert.deepEqual([...got].sort(), wanted.sort(), `${group}/${stem}: invalid companion set`);
  }
  return [...sources].sort();
}

function readPairs(text, file) {
  const result = {};
  for (const line of text.split(/\r?\n/).filter(Boolean)) {
    const split = line.indexOf("=");
    assert.ok(split > 0, `${file}: malformed record ${line}`);
    const key = line.slice(0, split);
    assert.ok(!(key in result), `${file}: duplicate key ${key}`);
    result[key] = line.slice(split + 1);
  }
  return result;
}

function readSemantic(text, file) {
  const records = text
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => {
      const columns = line.split("\t");
      assert.equal(columns.length, 3, `${file}: malformed semantic record`);
      assert.ok(columns[0], `${file}: missing record kind`);
      assert.equal(
        columns[0] === "document" ? columns[1] === "" : columns[1].startsWith("/"),
        true,
        `${file}: invalid semantic path`,
      );
      let payload;
      try {
        payload = JSON.parse(columns[2]);
      } catch (error) {
        throw new Error(`${file}: invalid JSON: ${error.message}`);
      }
      assert.ok(
        payload && typeof payload === "object" && !Array.isArray(payload),
        `${file}: record must be an object`,
      );
      return { kind: columns[0], path: columns[1], data: payload };
    });
  assert.equal(records[0]?.kind, "document", `${file}: missing leading document record`);
  assert.equal(records[0]?.path, "", `${file}: document path must be empty`);
  return records;
}

function typeDisplay(type, depth = 0) {
  assert.ok(type && depth <= 64, "invalid or excessively nested type");
  const info = type.info;
  if (info.name) return info.name;
  if ([16, 17, 18, 19].includes(info.kind)) {
    return `${new Map([
      [16, "array"],
      [17, "map"],
      [18, "tuple"],
      [19, "optional"],
    ]).get(info.kind)}<${info.arguments.map((item) => typeDisplay(item, depth + 1)).join(", ")}>`;
  }
  if (info.kind === 23)
    return info.branches.map((item) => typeDisplay(item, depth + 1)).join(" | ");
  if (info.kind === 20 && info.underlying) return typeDisplay(info.underlying, depth + 1);
  return info.canonical;
}

function typeName(type) {
  return type.info.name || type.info.canonical;
}
function unionLabels(type) {
  const info = type.info;
  if (info.kind === 20 && info.underlying?.info.kind === 23) return unionLabels(info.underlying);
  if (info.kind === 23) return info.branches.flatMap(unionLabels);
  return info.name ? [info.name] : [];
}

function valueJSON(value, inline = false, includeDeclared = true, depth = 0, source = "") {
  assert.ok(depth <= 256, "value nesting exceeds semantic record limit");
  const info = value.info;
  const category = valueCategories.get(info.category);
  assert.ok(category, `unknown value category ${info.category}`);
  const result = { category };
  if (!inline || ["null", "array", "object"].includes(category))
    result.type = info.resolvedType ? typeDisplay(info.resolvedType) : category;
  if (
    info.declaredType &&
    !inline &&
    (includeDeclared || (info.declaredType.info.kind >= 6 && info.declaredType.info.kind <= 21))
  )
    result.declared_type = typeDisplay(info.declaredType);
  if (category === "bool" || category === "string") result.value = value.scalar;
  if (category === "number") {
    result.lexeme = value.scalar.lexeme;
    result.canonical = value.scalar.canonical();
  }
  if (category === "object") result.keys = value.keys;
  if (category === "array") {
    result.length = value.length;
    if ([16, 17].includes(info.resolvedType?.info.kind))
      result.mixed = Boolean(info.resolvedType.info.flags & 1);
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
  } else if (
    category === "object" &&
    info.resolvedType &&
    [17, 20].includes(info.resolvedType.info.kind)
  ) {
    result.mixed = Boolean(info.resolvedType.info.flags & 1);
  }
  if (category === "object" && info.unionBranch) {
    result.dynamic_type = typeDisplay(info.dynamicType);
    result.union_branch = info.unionBranch;
    if (info.unionDiscriminator) {
      result.selected_branch = typeName(info.dynamicType);
      result.union_path = Array.from({ length: Number(info.unionPathCount) }, (_, i) =>
        value.unionPathAt(i),
      );
      result.discriminator = info.unionDiscriminator;
      result.contract_version = "v0.4.0";
      result.discriminator_key = info.unionDiscriminatorKey;
      const before = new TextEncoder().encode(source).slice(0, Number(info.discriminatorOffset));
      const prefix = new TextDecoder().decode(before);
      const lines = prefix.split("\n");
      result.discriminator_position = {
        line: lines.length,
        column: [...lines.at(-1)].length + 1,
        offset: Number(info.discriminatorOffset),
      };
    }
  } else if (info.dynamicType && info.unionBranch) {
    result.dynamic_type = typeDisplay(info.dynamicType);
    result.union_branch = info.unionBranch;
  }
  if (info.flags & 8) result.extra = true;
  return result;
}

function semanticRecords(document) {
  const records = [
    {
      kind: "document",
      path: "",
      data: {
        version: "v0.3.0",
        root_kind: "object",
        constants: document.names,
        default: document.defaultName,
      },
    },
  ];
  const schema = document.schema;
  for (let i = 0; i < schema.typeCount; i++) {
    const type = schema.typeAt(i);
    const info = type.info;
    const kind = typeKinds.get(info.kind);
    if (!kind) continue;
    const name = info.name;
    const path = `/types/${name.replaceAll("~", "~0").replaceAll("/", "~1")}`;
    const data = { kind, name };
    if (kind === "alias" || kind === "enum") data.underlying = typeDisplay(info.underlying);
    data.identity = info.identity;
    if (kind === "struct")
      data.fields = Array.from({ length: type.fieldCount }, (_, j) => type.fieldAt(j).info.name);
    if (kind === "enum")
      data.members = Array.from(
        { length: type.enumMemberCount },
        (_, j) => type.enumMemberAt(j).info.name,
      );
    if (kind === "union") {
      data.branches = info.branches.map(typeDisplay);
      const union = type.unionInfo;
      if (union.requiresDiscriminator)
        Object.assign(data, {
          contract_version: "v0.4.0",
          discriminator_required: true,
          discriminator_key: union.discriminatorKey,
          branch_labels: info.branches.flatMap(unionLabels),
        });
    }
    records.push({ kind: "schema", path, data });
    if (kind === "struct")
      for (let j = 0; j < type.fieldCount; j++) {
        const field = type.fieldAt(j).info;
        records.push({
          kind: "field",
          path: `${path}/fields/${field.name}`,
          data: {
            name: field.name,
            type: typeDisplay(field.type),
            required: field.required,
            optional: field.optional,
            has_default: field.hasDefault,
            ...(field.hasDefault
              ? { default: valueJSON(field.defaultValue, true, true, 0, document.source) }
              : {}),
          },
        });
      }
    if (kind === "enum")
      for (let j = 0; j < type.enumMemberCount; j++) {
        const member = type.enumMemberAt(j).info;
        records.push({
          kind: "enum-member",
          path: `${path}/members/${j}`,
          data: {
            name: member.name,
            value: valueJSON(member.value, true, true, 0, document.source),
          },
        });
      }
  }
  for (const declaration of document.declarations) {
    const info = declaration.info;
    const kind = declarationKinds.get(info.kind);
    const data = { index: Number(info.index), kind, name: info.name };
    if (info.declaredType) data.declared_type = typeDisplay(info.declaredType);
    else if (kind !== "default") data.declared_type = null;
    if (info.resolvedType) data.inferred_type = typeDisplay(info.resolvedType);
    else if (kind !== "default") data.inferred_type = null;
    data.dependencies = Array.from({ length: Number(info.dependencyCount) }, (_, i) =>
      declaration.dependencyAt(i),
    );
    if (info.reference && kind === "const") data.reference = info.reference;
    const valuePath =
      kind === "const" && info.value
        ? `/values/${info.name.replaceAll("~", "~0").replaceAll("/", "~1")}`
        : null;
    if (valuePath) data.value_path = valuePath;
    records.push({ kind: "declaration", path: `/declarations/${Number(info.index)}`, data });
    if (valuePath) appendValueRecords(records, info.value, valuePath, 0, document.source);
  }
  return records;
}

function escapePathSegment(segment) {
  return segment.replace(/[~\/\u0000-\u001f]/g, (character) => {
    if (character === "~") return "~0";
    if (character === "/") return "~1";
    return `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`;
  });
}

function appendValueRecords(records, value, path, depth = 0, source = "") {
  const info = value.info;
  records.push({
    kind: "value",
    path,
    data: valueJSON(
      value,
      false,
      depth === 0 ||
        Boolean(
          info.declaredType &&
          info.declaredType.info.kind >= 6 &&
          info.declaredType.info.kind <= 21,
        ),
      depth,
      source,
    ),
  });
  if (![5, 6].includes(info.category) || (info.reference && (depth !== 0 || info.structName)))
    return;
  for (let i = 0; i < value.length; i++) {
    const key = info.category === 5 ? String(i) : value.keys[i];
    const childPath = info.category === 5 ? `${path}/${key}` : `${path}/${escapePathSegment(key)}`;
    appendValueRecords(
      records,
      info.category === 5 ? value.at(i) : value.get(key),
      childPath,
      depth + 1,
      source,
    );
  }
}

function compareRecords(actual, expected, source) {
  assert.equal(actual.length, expected.length, `${source}: semantic record count`);
  for (let i = 0; i < expected.length; i++) {
    assert.equal(actual[i].kind, expected[i].kind, `${source}: record ${i} kind`);
    assert.equal(actual[i].path, expected[i].path, `${source}: record ${i} path`);
    assert.deepEqual(actual[i].data, expected[i].data, `${source}: record ${i} data`);
  }
}

function readSemanticText(text, file) {
  return readSemantic(text, file);
}

const phaseNames = new Map([
  [1, "lexical"],
  [2, "syntax"],
  [3, "resolution"],
  [4, "inference"],
  [5, "validation"],
  [6, "conversion"],
  [7, "encoding"],
]);
function assertDiagnostic(expected, error, source) {
  assert.notEqual(error.status, 0, `${source}: nonzero parse status`);
  assert.ok(error.diagnostics.length, `${source}: diagnostics missing`);
  const item = error.diagnostics[0];
  const required = ["category", "offset", "line", "column"];
  for (const key of required) assert.ok(expected[key] !== undefined, `${source}: missing ${key}`);
  const code = categoryCodes[expected.category];
  if (expected.code === undefined && code !== undefined) {
    if (expected.category === "resource-limit") {
      assert.ok(
        item.code >= 7001 && item.code <= 7008,
        `${source}: resource-limit diagnostic code`,
      );
    } else {
      assert.equal(item.code, code, `${source}: category diagnostic code`);
    }
  }
  const checks = {
    code: `TLPS${String(item.code).padStart(4, "0")}`,
    severity: "error",
    phase: phaseNames.get(item.phase),
    offset: String(item.offset),
    line: String(item.line),
    column: String(item.column),
    end_offset: String(item.endOffset),
    end_line: String(item.endLine),
    end_column: String(item.endColumn),
    path: item.path,
    origin: item.origin,
    related: JSON.stringify(
      item.related.map((span) => ({
        offset: Number(span.offset),
        end_offset: Number(span.endOffset),
        line: span.line,
        column: span.column,
        end_line: span.endLine,
        end_column: span.endColumn,
        label: span.label,
      })),
    ),
  };
  for (const [key, actual] of Object.entries(checks)) {
    if (expected[key] !== undefined) {
      if (key === "related")
        assert.deepEqual(JSON.parse(expected[key]), JSON.parse(actual), `${source}: ${key}`);
      else assert.equal(expected[key], actual, `${source}: ${key}`);
    }
  }
  assert.ok(item.message, `${source}: diagnostic message missing`);
}

function readLimits(text, file) {
  const pairs = readPairs(text, file);
  assert.ok(Object.keys(pairs).length, `${file}: empty limits`);
  const limits = {};
  for (const [key, value] of Object.entries(pairs)) {
    assert.match(key, /^max_[a-z_]+$/, `${file}: invalid limit name`);
    assert.match(value, /^\d+$/, `${file}: invalid limit value`);
    const number = Number(value);
    assert.ok(Number.isSafeInteger(number) && number >= 0, `${file}: invalid limit value`);
    limits[key] = number;
  }
  return limits;
}

test("shared fixture discovery is strict and complete", async () => {
  let total = 0;
  for (const group of groups) {
    const names = await readdir(resolve(root, group));
    const stems = discover(group, names);
    total += stems.length;
  }
  assert.equal(total, 131);
});

test("object-key path segments escape only the specified characters", () => {
  assert.equal(escapePathSegment("/~"), "~1~0");
  assert.equal(
    escapePathSegment(
      Array.from({ length: 0x20 }, (_, code) => String.fromCharCode(code)).join(""),
    ),
    Array.from({ length: 0x20 }, (_, code) => `\\u${code.toString(16).padStart(4, "0")}`).join(""),
  );
  assert.equal(escapePathSegment("\\"), "\\");
  assert.equal(escapePathSegment('"'), '"');
});

test("reference-work alias enforces the shared fixture limit", async () => {
  const stem = "reference-alias-over";
  const directory = resolve(root, "limits");
  const source = await readFile(resolve(directory, `${stem}.tlps`), "utf8");
  const limits = readLimits(
    await readFile(resolve(directory, `${stem}.limits`), "utf8"),
    `${stem}.limits`,
  );
  let caught;
  try {
    parse(source, { limits });
  } catch (error) {
    caught = error;
  }
  assert.ok(caught, `${stem}: expected parse failure`);
  assert.equal(caught.diagnostics[0]?.code, 7008);
});

test("shared specification fixtures match semantics, diagnostics, limits, and canonical bytes", async () => {
  for (const group of groups) {
    const directory = resolve(root, group);
    const stems = discover(group, await readdir(directory));
    for (const stem of stems) {
      const label = `${group}/${stem}`;
      const source = await readFile(resolve(directory, `${stem}.tlps`), "utf8");
      const expectedErrorFile = resolve(directory, `${stem}.expected.error`);
      const wantsError =
        group === "invalid" || (group === "limits" && (await exists(expectedErrorFile)));
      const limits =
        group === "limits"
          ? readLimits(
              await readFile(resolve(directory, `${stem}.limits`), "utf8"),
              `${label}.limits`,
            )
          : undefined;
      if (wantsError) {
        const expected = readPairs(
          await readFile(expectedErrorFile, "utf8"),
          `${label}.expected.error`,
        );
        const required = ["category", "offset", "line", "column"];
        const allowed = new Set([
          ...required,
          "code",
          "severity",
          "phase",
          "origin",
          "end_offset",
          "end_line",
          "end_column",
          "path",
          "cause",
          "related",
        ]);
        for (const key of required)
          assert.ok(expected[key] !== undefined, `${label}: missing ${key}`);
        for (const key of Object.keys(expected))
          assert.ok(allowed.has(key), `${label}: unknown diagnostic field ${key}`);
        assert.equal(
          expected.end_offset !== undefined,
          expected.end_line !== undefined && expected.end_column !== undefined,
          `${label}: incomplete end position`,
        );
        let caught;
        try {
          parse(source, limits ? { limits } : undefined);
        } catch (error) {
          caught = error;
        }
        assert.ok(caught, `${label}: expected parse failure`);
        assertDiagnostic(expected, caught, label);
        continue;
      }
      const expected = readSemanticText(
        await readFile(resolve(directory, `${stem}.expected.values`), "utf8"),
        `${label}.expected.values`,
      );
      const document = parse(source, limits ? { limits } : undefined);
      try {
        compareRecords(semanticRecords(document), expected, label);
        if (group === "canonical") {
          const wanted = await readFile(resolve(directory, `${stem}.expected.output`), "utf8");
          const encoded = canonical(document);
          assert.equal(encoded, wanted, `${label}: canonical bytes`);
          const reparsed = parse(encoded);
          try {
            assert.equal(canonical(reparsed), wanted, `${label}: canonical idempotence`);
            const omitNumberLexeme = (records) =>
              records.map((record) => {
                if (record.data.category !== "number") return record;
                const { lexeme, ...data } = record.data;
                return { ...record, data };
              });
            compareRecords(
              omitNumberLexeme(semanticRecords(reparsed)),
              omitNumberLexeme(expected),
              `${label} canonical reparse`,
            );
          } finally {
            reparsed.close();
          }
        }
      } finally {
        document.close();
      }
    }
  }
});

async function exists(path) {
  try {
    await readFile(path);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}
