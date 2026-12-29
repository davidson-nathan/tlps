import { parse, type SyntaxNode } from "./syntax";
import { lex } from "./lexer";

export interface DeclarationPart { key: string; kind: string; text: string; start: number; end: number }
export interface Change { path: string; kind: "added" | "removed" | "changed"; before?: string; after?: string }
export interface ValueTarget { label: string; node: SyntaxNode; parent?: SyntaxNode; entry?: SyntaxNode }

function tokenText(node?: SyntaxNode): string {
  return node?.token?.text ?? node?.children[0]?.token?.text ?? "";
}

export function declarations(source: string): DeclarationPart[] {
  const tree = parse(source);
  if (tree.root.error) throw new Error("The document contains incomplete syntax.");
  return tree.root.children.map((node) => {
    const name = tokenText(node.children[1]);
    const key = node.kind === "default-declaration" ? "@default" : name;
    if (!key) throw new Error("A declaration has no name.");
    return { key, kind: node.kind, text: source.slice(node.span.start, node.span.end), ...node.span };
  });
}

export function compareCanonical(left: string, right: string): Change[] {
  const a = new Map(declarations(left).map((part) => [part.key, part]));
  const b = new Map(declarations(right).map((part) => [part.key, part]));
  const changes: Change[] = [];
  for (const key of new Set([...a.keys(), ...b.keys()])) {
    const before = a.get(key);
    const after = b.get(key);
    if (!before) changes.push({ path: key, kind: "added", after: after!.text });
    else if (!after) changes.push({ path: key, kind: "removed", before: before.text });
    else if (before.text !== after.text) {
      const details = compareParts(key, before.text, after.text);
      changes.push(...(details.length ? details : [{ path: key, kind: "changed" as const, before: before.text, after: after.text }]));
    }
  }
  return changes;
}

function compareParts(path: string, left: string, right: string): Change[] {
  const a = parse(left).root.children[0];
  const b = parse(right).root.children[0];
  if (!a || !b || a.kind !== b.kind) return [];
  const result: Change[] = [];
  const compareChildren = (x: SyntaxNode, y: SyntaxNode, kinds: string[], prefix: string): void => {
    const parts = (node: SyntaxNode, source: string) => new Map(node.children
      .filter((child) => kinds.includes(child.kind))
      .map((child) => [keyOf(child), { node: child, text: source.slice(child.span.start, child.span.end) }]));
    const first = parts(x, left);
    const second = parts(y, right);
    for (const key of new Set([...first.keys(), ...second.keys()])) {
      const old = first.get(key);
      const next = second.get(key);
      const name = `${prefix}.${key}`;
      if (!old) result.push({ path: name, kind: "added", after: next!.text });
      else if (!next) result.push({ path: name, kind: "removed", before: old.text });
      else if (old.text !== next.text) {
        if (["object-value", "struct-value", "forced-instantiation"].includes(old.node.children[2]?.kind) &&
            old.node.children[2]?.kind === next.node.children[2]?.kind) {
          const count = result.length;
          compareChildren(old.node.children[2], next.node.children[2], ["object-entry", "struct-entry"], name);
          if (result.length > count) continue;
        }
        result.push({ path: name, kind: "changed", before: old.text, after: next.text });
      }
    }
  };
  if (a.kind === "struct-declaration") compareChildren(a, b, ["struct-field"], path);
  else if (a.kind === "enum-declaration") compareChildren(a, b, ["enum-member"], path);
  else if (a.kind === "const-declaration") {
    const value = (node: SyntaxNode) => {
      const index = node.children.findIndex((child) => child.token?.kind === "=");
      return node.children[index + 1];
    };
    const x = value(a);
    const y = value(b);
    if (x && y && x.kind === y.kind && ["object-value", "struct-value", "forced-instantiation"].includes(x.kind) &&
      left.slice(0, x.span.start) === right.slice(0, y.span.start)) {
      compareChildren(x, y, ["object-entry", "struct-entry"], path);
    }
  }
  return result;
}

// Inputs are validated documents. Preserve original source and comments on both sides.
export function mergeDocuments(left: string, right: string, leftCanonical: string, rightCanonical: string): string {
  const leftParts = declarations(left);
  const rightParts = declarations(right);
  const leftMap = new Map(declarations(leftCanonical).map((part) => [part.key, part]));
  const rightMap = new Map(declarations(rightCanonical).map((part) => [part.key, part]));
  const conflicts = [...rightMap.keys()].filter((key) => leftMap.has(key) &&
    leftMap.get(key)!.text !== rightMap.get(key)!.text);
  if (conflicts.length) throw new Error(`Conflicting declarations: ${conflicts.join(", ")}.`);
  let previous = 0;
  const additions: string[] = [];
  for (const part of rightParts) {
    const chunk = right.slice(previous, part.end);
    previous = part.end;
    if (!leftMap.has(part.key)) additions.push(chunk);
  }
  if (!additions.length) return left;
  const defaultPart = leftParts.find((part) => part.key === "@default");
  const insert = defaultPart?.start ?? left.length;
  const suffix = right.slice(previous);
  return left.slice(0, insert) + "\n" + additions.join("\n") + suffix + "\n" + left.slice(insert);
}

function keyOf(entry: SyntaxNode): string {
  const raw = tokenText(entry.children[0]);
  if (raw.startsWith('"')) {
    try { return String(JSON.parse(raw)); } catch { return raw; }
  }
  return raw;
}

export function valueTargets(source: string): ValueTarget[] {
  const tree = parse(source);
  if (tree.root.error) throw new Error("The document contains incomplete syntax.");
  const result: ValueTarget[] = [];
  const visit = (node: SyntaxNode, label: string, parent?: SyntaxNode, entry?: SyntaxNode): void => {
    result.push({ label, node, parent, entry });
    if (node.kind === "object-value" || node.kind === "struct-value" || node.kind === "forced-instantiation") {
      for (const child of node.children.filter((c) => c.kind === "object-entry" || c.kind === "struct-entry")) {
        const value = child.children[2];
        if (value) visit(value, `${label}.${keyOf(child)}`, node, child);
      }
    } else if (node.kind === "array-value") {
      const values = node.children.filter((c) => c.kind !== "token");
      values.forEach((child, index) => visit(child, `${label}[${index}]`, node, child));
    }
  };
  for (const decl of tree.root.children.filter((c) => c.kind === "const-declaration")) {
    const equals = decl.children.findIndex((c) => c.token?.kind === "=");
    const value = decl.children[equals + 1];
    if (equals >= 0 && value) visit(value, tokenText(decl.children[1]));
  }
  return result;
}

export function validValue(value: string): boolean {
  const source = `const value = ${value};`;
  const tree = parse(source);
  if (tree.root.error || tree.root.children.length !== 1) return false;
  const decl = tree.root.children[0];
  const equals = decl.children.findIndex((c) => c.token?.kind === "=");
  const node = decl.children[equals + 1];
  return !!node && source.slice(node.span.start, node.span.end) === value.trim();
}

export function replaceValue(source: string, target: ValueTarget, value: string): string {
  if (!validValue(value)) throw new Error("Enter one complete TLPS value.");
  return source.slice(0, target.node.span.start) + value.trim() + source.slice(target.node.span.end);
}

export function deleteEntry(source: string, target: ValueTarget): string {
  if (!target.parent || !target.entry) throw new Error("Only collection entries can be deleted.");
  const entry = target.entry;
  const siblings = target.parent.children;
  const index = siblings.indexOf(entry);
  const next = siblings[index + 1];
  const prev = siblings[index - 1];
  const comma = next?.token?.kind === "," ? next : prev?.token?.kind === "," ? prev : undefined;
  const ranges = [entry.span, ...(comma ? [comma.span] : [])].sort((a, b) => b.start - a.start);
  let result = source;
  for (const range of ranges) result = result.slice(0, range.start) + result.slice(range.end);
  return result;
}

export function addField(source: string, target: ValueTarget, name: string, value: string): string {
  if (!["object-value", "struct-value", "forced-instantiation"].includes(target.node.kind)) {
    throw new Error("Select an object or struct value.");
  }
  if (!name.trim() || !validValue(value)) throw new Error("Enter a field name and one complete TLPS value.");
  const fields = target.node.children.filter((c) => c.kind === "object-entry" || c.kind === "struct-entry");
  if (fields.some((field) => keyOf(field) === name)) throw new Error("That field already exists.");
  const close = target.node.children.at(-1);
  if (close?.token?.kind !== "}") throw new Error("The collection is incomplete.");
  const significant = lex(source.slice(target.node.span.start, close.span.start))
    .filter((t) => !["EOF", "WHITESPACE", "LINE_COMMENT", "BLOCK_COMMENT"].includes(t.kind));
  const last = significant.at(-1)?.kind;
  const separator = fields.length && last !== "," ? "," : "";
  const key = target.node.kind === "object-value" ? JSON.stringify(name) : name;
  if (target.node.kind !== "object-value" && !/^[A-Za-z_]\w*$/.test(name)) throw new Error("Struct field names must be identifiers.");
  const operator = target.node.kind === "object-value" ? ": " : " = ";
  const end = close.span.start;
  let prefix = source.slice(0, end);
  if (separator && fields.length) {
    const position = fields[fields.length - 1].span.end;
    prefix = source.slice(0, position) + "," + source.slice(position, end);
  }
  return prefix + `\n  ${key}${operator}${value.trim()}\n` + source.slice(end);
}
