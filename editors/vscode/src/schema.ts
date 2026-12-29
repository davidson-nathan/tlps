import type { SyntaxNode, SyntaxTree } from "./syntax";

export type SchemaOrigin = "document" | "slice" | "stale";

export interface SchemaField {
  name: string;
  type: string;
  required: boolean;
  optional: boolean;
  hasDefault: boolean;
  defaultValue?: string;
}

export interface SchemaType {
  kind: string;
  name: string;
  label: string;
  fields: SchemaField[];
  members: Array<{ name: string; value?: unknown; literal?: string }>;
  branches: string[];
  branchLabels: string[];
  requiresDiscriminator: boolean;
  discriminatorKey?: string;
}

export interface SchemaSnapshot {
  types: SchemaType[];
  valueFacts?: Array<{
    name: string;
    declaredType?: string;
    resolvedType?: string;
    enumName?: string;
    enumMember?: string;
  }>;
}

export function mergeSchemaSnapshot(
  previous: { schema?: SchemaSnapshot } | undefined,
  incoming: SchemaSnapshot | undefined,
  origin: "document" | "slice" | undefined,
): { schema?: SchemaSnapshot; schemaOrigin?: SchemaOrigin } {
  return incoming
    ? { schema: incoming, schemaOrigin: origin }
    : previous?.schema
      ? { schema: previous.schema, schemaOrigin: "stale" }
      : {};
}

export function schemaSlice(tree: SyntaxTree): string {
  return tree.root.children
    .filter((node) => node.kind === "struct-declaration" ||
      node.kind === "type-declaration" || node.kind === "enum-declaration")
    .map((node) => tree.source.slice(node.span.start, node.span.end))
    .join("\n");
}

export function expectedTypeAt(
  tree: SyntaxTree,
  schema: SchemaSnapshot | undefined,
  offset: number,
): string | undefined {
  const path = nodePath(tree.root, offset);
  if (path.length < 2) return undefined;
  let value: SyntaxNode | undefined;
  for (let index = path.length - 1; index >= 0; index -= 1) {
    if (isValue(path[index].kind)) {
      value = path[index];
      break;
    }
  }
  if (!value) return undefined;
  const valueIndex = path.indexOf(value);
  for (let index = valueIndex - 1; index >= 0; index -= 1) {
    const parent = path[index];
    if (parent.kind === "const-declaration") {
      const nested = path.slice(index + 1, valueIndex + 1).find((node) =>
        node.kind === "array-value" || node.kind === "object-value" ||
        node.kind === "struct-value" || node.kind === "forced-instantiation");
      if (nested) {
        const context = enclosingExpectedType(tree, path.slice(0, index + 1), schema);
        if (context) {
          const expected = nestedExpectedType(tree, nested, value, context, schema, offset);
          if (expected) return expected;
        }
      }
      const explicit = parent.children.find((child) => child.kind === "type-name" ||
        child.kind === "type-constructor" || child.kind === "union-type");
      return explicit ? resolveTypeNode(tree, explicit, schema) : undefined;
    }
    if (parent.kind === "struct-field") {
      const nested = path.slice(index + 1, valueIndex + 1).find((node) =>
        node.kind === "array-value" || node.kind === "object-value" ||
        node.kind === "struct-value" || node.kind === "forced-instantiation");
      if (nested) {
        const context = enclosingExpectedType(tree, path.slice(0, index + 1), schema);
        if (context) {
          const expected = nestedExpectedType(tree, nested, value, context, schema, offset);
          if (expected) return expected;
        }
      }
      const explicit = parent.children.find((child) => child.kind === "type-name" ||
        child.kind === "type-constructor" || child.kind === "union-type");
      if (explicit) return resolveTypeNode(tree, explicit, schema);
    }
    if (parent.kind === "array-value" || parent.kind === "object-value" ||
        parent.kind === "struct-value" || parent.kind === "forced-instantiation") {
      const context = enclosingExpectedType(tree, path.slice(0, index + 1), schema);
      if (!context) return undefined;
      return nestedExpectedType(tree, parent, value, context, schema, offset);
    }
  }
  return undefined;
}

function enclosingExpectedType(
  tree: SyntaxTree,
  path: SyntaxNode[],
  schema: SchemaSnapshot | undefined,
): string | undefined {
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const parent = path[index];
    if (parent.kind !== "const-declaration" && parent.kind !== "struct-field") continue;
    const type = parent.children.find((child) => child.kind === "type-name" ||
      child.kind === "type-constructor" || child.kind === "union-type");
    return type ? resolveTypeNode(tree, type, schema) : undefined;
  }
  return undefined;
}

function nestedExpectedType(
  tree: SyntaxTree,
  collection: SyntaxNode,
  value: SyntaxNode,
  label: string,
  schema: SchemaSnapshot | undefined,
  offset: number,
): string | undefined {
  const resolved = resolveAlias(label, schema);
  const generic = parseGeneric(resolved);
  if (collection.kind === "array-value" && generic?.name === "array") return generic.arguments[0] || undefined;
  if (collection.kind === "array-value" && generic?.name === "tuple") {
    const values = collection.children.filter((child) => isValue(child.kind));
    return generic.arguments[values.indexOf(value)] || undefined;
  }
  if (collection.kind === "object-value") return generic?.name === "map" ? generic.arguments[1] : undefined;

  const type = schema?.types.find((item) => item.name === resolved || item.label === resolved);
  if (!type) return undefined;
  const entry = collection.children.find((child) =>
    (child.kind === "struct-entry" || child.kind === "object-entry") &&
    child.span.start <= offset && offset <= child.span.end);
  if (!entry) return undefined;
  const key = entry.children[0]?.token?.text ?? entry.children[0]?.children[0]?.token?.text;
  const fieldType = type.fields.find((field) => field.name === unquote(key ?? ""))?.type;
  if (!fieldType) return undefined;
  const resolvedFieldType = resolveAlias(fieldType, schema, tree);
  const optional = parseGeneric(resolvedFieldType);
  return optional?.name === "optional" ? optional.arguments[0] : resolvedFieldType;
}

function resolveTypeNode(tree: SyntaxTree, node: SyntaxNode, schema: SchemaSnapshot | undefined): string {
  if (node.kind === "union-type") {
    return node.children.filter((child) => child.kind === "type-name" || child.kind === "type-constructor" ||
      child.kind === "union-type").map((child) => resolveTypeNode(tree, child, schema)).join(" | ");
  }
  const first = node.children[0];
  if (node.kind === "type-name") {
    const name = first?.token?.text ?? "";
    return resolveAlias(name, schema, tree);
  }
  if (node.kind !== "type-constructor" || !first?.token) return "";
  const args = node.children.filter((child) => child.kind === "type-name" ||
    child.kind === "type-constructor" || child.kind === "union-type");
  const name = first.token.text;
  if (name === "optional") return args.length === 1 ? resolveTypeNode(tree, args[0], schema) : "";
  return `${name}<${args.map((argument) => resolveTypeNode(tree, argument, schema)).join(", ")}>`;
}

function resolveAlias(name: string, schema: SchemaSnapshot | undefined, tree?: SyntaxTree, seen = new Set<string>()): string {
  if (seen.has(name)) return name;
  seen.add(name);
  const alias = schema?.types.find((type) => type.kind === "alias" && type.name === name);
  if (alias && alias.label !== name) return resolveAlias(alias.label, schema, tree, seen);
  if (tree) {
    const declaration = tree.root.children.find((node) =>
      node.kind === "type-declaration" && node.children[1]?.token?.text === name);
    const underlying = declaration?.children.find((child) =>
      child.kind === "type-name" || child.kind === "type-constructor" || child.kind === "union-type");
    if (underlying) return resolveTypeNode(tree, underlying, schema);
  }
  return name;
}

function parseGeneric(type: string): { name: string; arguments: string[] } | undefined {
  const open = type.indexOf("<");
  if (open < 1 || !type.endsWith(">")) return undefined;
  const args: string[] = [];
  let depth = 0;
  let start = open + 1;
  for (let index = start; index < type.length - 1; index += 1) {
    if (type[index] === "<") depth += 1;
    else if (type[index] === ">") depth -= 1;
    else if (type[index] === "," && depth === 0) {
      args.push(type.slice(start, index).trim());
      start = index + 1;
    }
  }
  args.push(type.slice(start, -1).trim());
  return { name: type.slice(0, open), arguments: args };
}

function nodePath(root: SyntaxNode, offset: number): SyntaxNode[] {
  const path: SyntaxNode[] = [];
  let current: SyntaxNode | undefined = root;
  while (current) {
    path.push(current);
    current = current.children.find((child) =>
      child.span.start <= offset && offset <= child.span.end &&
      (child.span.start !== child.span.end || child.synthetic));
  }
  return path;
}

function isValue(kind: SyntaxNode["kind"]): boolean {
  return kind === "scalar-value" || kind === "reference" || kind === "array-value" ||
    kind === "object-value" || kind === "struct-value" || kind === "forced-instantiation";
}

function unquote(value: string): string {
  if (!value.startsWith('"')) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value.slice(1, -1);
  }
}
