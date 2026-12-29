import { parentPort } from "node:worker_threads";
import { existsSync } from "node:fs";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";

interface Binding {
  native: { abiGetInfo(): Record<string, unknown> };
  parse(text: string): {
    canonical(): string;
    declarations: Array<{ info: Record<string, unknown> }>;
    schema: BindingSchema;
    close(): void;
  };
}

interface BindingSchema {
  typeCount: number;
  typeAt(index: number): BindingType;
}

interface BindingType {
  info: {
    kind: number;
    name: string;
    canonical: string;
    underlying?: BindingType;
    arguments: BindingType[];
    branches: BindingType[];
  };
  fieldCount: number;
  fieldAt(index: number): { info: Record<string, any> };
  enumMemberCount: number;
  enumMemberAt(index: number): { info: Record<string, any> };
  unionInfo: Record<string, any>;
}

const port = parentPort;
if (!port) throw new Error("TLPS engine worker requires a parent port");

void loadBinding().then(
  ({ binding }) => {
    let abi: Record<string, unknown>;
    try {
      abi = binding.native.abiGetInfo();
      const abiVersion = versionLabel(abi.abiVersion);
      if (abiVersion !== "1.0") throw new Error(`Unsupported engine ABI ${abiVersion}`);
      const check = binding.parse("const selfCheck = 1;");
      check.close();
      port.postMessage({
        type: "ready",
        abiVersion,
        languageContract: versionLabel(abi.languageContract),
        publicBaseline: versionLabel(abi.publicBaseline),
        canonicalFormat: versionLabel(abi.canonicalFormat),
      });
    } catch (error) {
      port.postMessage({ type: "unavailable", message: describeError(error) });
      return;
    }
    port.on("message", (message: any) => {
      if (message?.type !== "analyze") return;
      const text = typeof message.text === "string" ? message.text : "";
      const schemaSlice = typeof message.schemaSlice === "string" ? message.schemaSlice : "";
      port.postMessage({ type: "result", id: message.id, snapshot: analyze(binding, text, schemaSlice, message.canonical === true) });
    });
  },
  (error: unknown) => port.postMessage({ type: "unavailable", message: describeError(error) }),
);

async function loadBinding(): Promise<{ binding: Binding }> {
  const extensionRoot = resolve(__dirname, basename(__dirname) === "src" ? "../.." : "..");
  const candidates = [
    resolve(extensionRoot, "engine", "src", "index.mjs"),
    resolve(extensionRoot, "..", "..", "bindings", "javascript", "src", "index.mjs"),
  ];
  const modulePath = candidates.find((candidate) => existsSync(candidate));
  if (!modulePath) {
    const error = new Error("TLPS JavaScript engine was not found");
    (error as NodeJS.ErrnoException).code = "ERR_TLPS_PREBUILD_NOT_FOUND";
    throw error;
  }
  return { binding: (await import(pathToFileURL(modulePath).href)) as Binding };
}

function analyze(binding: Binding, text: string, schemaSlice: string, canonical: boolean): Record<string, unknown> {
  try {
    const document = binding.parse(text);
    try {
      return {
        declarations: document.declarations.map((declaration) => plain(declaration.info)),
        diagnostics: [],
        schema: summarizeSchema(document.schema, document.declarations),
        schemaOrigin: "document",
        ...(canonical ? { canonical: document.canonical() } : {}),
      };
    } finally {
      document.close();
    }
  } catch (error) {
    const diagnostics = getDiagnostics(error);
    if (!schemaSlice) return { declarations: [], diagnostics, schema: undefined, schemaOrigin: undefined };
    try {
      const slice = schemaSlice.trimEnd();
      const schema = binding.parse(slice.endsWith(";") ? slice : `${slice};`);
      try {
        const summary = summarizeSchema(schema.schema);
        return {
          declarations: [],
          diagnostics,
          schema: summary,
          schemaOrigin: "slice",
        };
      } finally {
        schema.close();
      }
    } catch {
      return { declarations: [], diagnostics, schema: undefined, schemaOrigin: undefined };
    }
  }
}

function summarizeSchema(
  schema: BindingSchema,
  declarations: Array<{ info: Record<string, any> }> = [],
): Record<string, unknown> {
  const types: Record<string, unknown>[] = [];
  for (let index = 0; index < schema.typeCount; index += 1) {
    const type = schema.typeAt(index);
    const info = type.info;
    const fields = Array.from({ length: info.kind === 22 ? type.fieldCount : 0 }, (_, fieldIndex) => {
      const field = type.fieldAt(fieldIndex).info;
      return {
        name: String(field.name ?? ""),
        type: field.type ? typeLabel(field.type) : "",
        required: Boolean(field.required),
        optional: Boolean(field.optional),
        hasDefault: Boolean(field.hasDefault),
        ...(field.defaultValue ? { defaultValue: displayValue(field.defaultValue) } : {}),
      };
    });
    const members = Array.from({ length: info.kind === 21 ? type.enumMemberCount : 0 }, (_, memberIndex) => {
      const member = type.enumMemberAt(memberIndex).info;
      return { name: String(member.name ?? ""), value: member.value ? member.value.toJS({ numbers: "string" }) : undefined,
        literal: member.value ? displayValue(member.value) : undefined };
    });
    const branches = info.branches.map(typeLabel);
    const union = info.kind === 23 ? type.unionInfo : {};
    types.push({
      kind: typeKind(info.kind),
      name: info.name,
      label: typeLabel(type),
      fields,
      members,
      branches,
      branchLabels: info.branches.flatMap(unionLabels),
      requiresDiscriminator: Boolean(union.requiresDiscriminator),
      discriminatorKey: union.discriminatorKey ?? undefined,
    });
  }
  const valueFacts = declarations.map(({ info }) => {
    const value = info.value?.info;
    return {
      name: String(info.name ?? ""),
      declaredType: info.declaredType ? typeLabel(info.declaredType) : undefined,
      resolvedType: info.resolvedType ? typeLabel(info.resolvedType) : undefined,
      enumName: value?.enumName,
      enumMember: value?.enumMember,
    };
  });
  return { types, valueFacts };
}

function displayValue(value: any, depth = 0): string | undefined {
  if (depth > 64) return undefined;
  try {
    const category = value.info.category;
    if (category === 4) return value.scalar.canonical();
    if (category === 5) return `[${value.children.map((child: any) => displayValue(child, depth + 1) ?? "…").join(", ")}]`;
    if (category === 6) return `{${value.keys.map((key: string) =>
      `${JSON.stringify(key)}: ${displayValue(value.get(key), depth + 1) ?? "…"}`).join(", ")}}`;
    return JSON.stringify(value.scalar);
  } catch { return undefined; }
}

function typeLabel(type: BindingType, depth = 0): string {
  if (depth > 64) return type.info.canonical;
  const info = type.info;
  if (info.name) return info.name;
  const constructors = new Map([[16, "array"], [17, "map"], [18, "tuple"], [19, "optional"]]);
  const constructor = constructors.get(info.kind);
  if (constructor) return `${constructor}<${info.arguments.map((item) => typeLabel(item, depth + 1)).join(", ")}>`;
  if (info.kind === 23) return info.branches.map((item) => typeLabel(item, depth + 1)).join(" | ");
  if (info.kind === 20 && info.underlying) return typeLabel(info.underlying, depth + 1);
  return info.canonical;
}

function unionLabels(type: BindingType, depth = 0): string[] {
  if (depth > 64) return [];
  const info = type.info;
  if (info.kind === 20 && info.underlying) return unionLabels(info.underlying, depth + 1);
  if (info.kind === 23) return info.branches.flatMap((branch) => unionLabels(branch, depth + 1));
  return info.name ? [info.name] : [];
}

function typeKind(kind: number): string {
  return new Map([[20, "alias"], [21, "enum"], [22, "struct"], [23, "union"]]).get(kind) ??
    new Map([[16, "array"], [17, "map"], [18, "tuple"], [19, "optional"]]).get(kind) ?? "builtin";
}

function getDiagnostics(error: unknown): Array<Record<string, unknown>> {
  if (!error || typeof error !== "object" || !("diagnostics" in error)) return [];
  return Array.isArray((error as { diagnostics?: unknown }).diagnostics)
    ? ((error as { diagnostics: unknown[] }).diagnostics).map((item) => plain(item))
    : [];
}

function plain(value: any): any {
  if (value === null || ["string", "number", "boolean", "bigint"].includes(typeof value)) return value;
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value !== "object") return undefined;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const item = value[key];
    if (key !== "_handle" && key !== "_owner" && typeof item !== "function") {
      result[key] = plain(item);
    }
  }
  return result;
}

function describeError(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error
    ? `${String((error as { code: unknown }).code)}: `
    : "";
  return `${code}${error instanceof Error ? error.message : String(error)}`;
}

function versionLabel(value: unknown): string {
  if (value && typeof value === "object" && "major" in value && "minor" in value) {
    const version = value as { major: unknown; minor: unknown };
    return `${String(version.major)}.${String(version.minor)}`;
  }
  return String(value ?? "");
}
