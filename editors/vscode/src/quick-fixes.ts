import * as vscode from "vscode";
import { lex } from "./lexer";
import { builtinTypeNames, builtinTypes } from "./type-vocabulary";
import type { DocumentAnalysis } from "./analysis";
import { parse, type SyntaxNode } from "./syntax";
import { returnSelector } from "./diagnostic-guidance";
import type { EngineDiagnostic, EngineSession } from "./engine";

export const quickFixCodes = new Set([
  "TLPS2001",
  "TLPS6004",
  "TLPS2004",
  "TLPS6009",
  "TLPS4001",
  "TLPS4002",
  "TLPS4004",
  "TLPS3001",
]);

export class TlpsCodeActionProvider implements vscode.CodeActionProvider {
  constructor(private readonly analysis?: DocumentAnalysis) {}

  provideCodeActions(
    document: vscode.TextDocument,
    _range: vscode.Range,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    const actions: vscode.CodeAction[] = [];
    if (context.only && context.only.contains(vscode.CodeActionKind.SourceFixAll.append("tlps"))) {
      const fixAllKind = vscode.CodeActionKind.SourceFixAll.append("tlps");
      const edit = new vscode.WorkspaceEdit();
      const ranges = new Set<string>();
      for (const diagnostic of vscode.languages.getDiagnostics(document.uri)) {
        if (diagnostic.code !== "TLPS4001") continue;
        const suggestion = this.suggestions(document, diagnostic).find((item) => item.title.startsWith("Change type to"));
        for (const replacement of suggestion?.edit?.get(document.uri) ?? []) {
          const key = `${document.offsetAt(replacement.range.start)}:${document.offsetAt(replacement.range.end)}`;
          if (ranges.has(key)) continue;
          ranges.add(key);
          edit.replace(document.uri, replacement.range, replacement.newText);
        }
      }
      if (!ranges.size) return [];
      const fix = new vscode.CodeAction("Fix unambiguous TLPS type names", fixAllKind);
      fix.edit = edit;
      return [fix];
    }
    for (const diagnostic of context.diagnostics) {
      const suggestions = this.suggestions(document, diagnostic);
      actions.push(...suggestions);
      if (typeof diagnostic.code !== "string" || !quickFixCodes.has(diagnostic.code)) continue;
      const action = this.actionFor(document, diagnostic);
      if (action) actions.push(action);
    }
    const seen = new Set<string>();
    return actions.filter((item) => {
      const edits = item.edit?.get(document.uri).map((edit) => [
        document.offsetAt(edit.range.start), document.offsetAt(edit.range.end), edit.newText,
      ]);
      const key = JSON.stringify([item.title, edits, item.command?.command]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  private suggestions(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction[] {
    const source = document.getText();
    const start = document.offsetAt(diagnostic.range.start);
    const end = document.offsetAt(diagnostic.range.end);
    const tree = parse(source);
    const schema = this.analysis?.snapshot(document)?.schema;
    const make = (title: string, range: vscode.Range, replacement: string): vscode.CodeAction => {
      const edit = new vscode.WorkspaceEdit();
      edit.replace(document.uri, range, replacement);
      return action(title, edit);
    };
    const extra = additionalFixes(document, diagnostic);
    if (extra.length) return extra;
    if (diagnostic.code === "TLPS6009" && /discriminator is required/i.test(diagnostic.message) && schema) {
      const prefix = source.slice(0, start);
      const typed = prefix.match(/\bconst\s+[A-Za-z_]\w*\s*:\s*([A-Za-z_]\w*)\s*=\s*$/);
      const union = schema.types.find((type) => type.kind === "union" && type.name === typed?.[1] && type.requiresDiscriminator);
      const opening = source.indexOf("{", start);
      if (union && opening >= 0 && opening <= end && !source.slice(opening, end).includes('"$type"')) {
        const hasFields = source.slice(opening + 1, end).trim().replace(/}$/, "").trim().length > 0;
        return union.branches.map((branch) => {
          const edit = new vscode.WorkspaceEdit();
          edit.insert(document.uri, document.positionAt(opening + 1),
            ` "$type": ${JSON.stringify(branch)}${hasFields ? ", " : " "}`);
          return action(`Add discriminator '${branch}'`, edit);
        });
      }
    }
    const field = diagnostic.message.match(/field "([^"]+)" (?:is )?not (?:defined|defined in)/i)?.[1];
    if (field && schema) {
      let instance: ReturnType<typeof findContainingInstantiation>;
      instance = findContainingInstantiation(source, start);
      const fields = schema.types.find((type) => type.kind === "struct" && type.name === instance?.name)?.fields ?? [];
      const candidate = closestName(field, fields.map((f) => f.name));
      const token = tree.tokens.find((t) => t.text === field && t.span.start >= start && t.span.end <= end);
      if (candidate && token) return [make(`Change field to '${candidate}'`,
        new vscode.Range(document.positionAt(token.span.start), document.positionAt(token.span.end)), candidate)];
    }
    const unknownType = diagnostic.message.match(/unknown type "([A-Za-z_]\w*)"/i)?.[1];
    if (unknownType) {
      const names = [...builtinTypes, ...tree.root.children
        .filter((node) => ["struct-declaration", "enum-declaration", "type-declaration"].includes(node.kind))
        .map((node) => node.children[1]?.token?.text ?? "").filter(Boolean)];
      const candidate = closestName(unknownType, names);
      if (candidate && source.slice(start, end) === unknownType) {
        return [make(`Change type to '${candidate}'`, diagnostic.range, candidate)];
      }
      const create = new vscode.CodeAction(`Create type alias '${unknownType}'`, vscode.CodeActionKind.QuickFix);
      create.command = { title: create.title, command: "tlps.createTypeAlias", arguments: [document.uri, unknownType] };
      return [create];
    }
    const enumName = diagnostic.message.match(/not a declared member of enum ([A-Za-z_]\w*)/)?.[1];
    if (enumName && schema) {
      const type = schema.types.find((t) => t.kind === "enum" && t.name === enumName);
      return (type?.members ?? []).filter((member) => member.literal !== undefined)
        .map((member) => make(`Use ${enumName}.${member.name}`, diagnostic.range, member.literal!));
    }
    return [];
  }

  private actionFor(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction | undefined {
    switch (diagnostic.code) {
      case "TLPS2001": {
        if (!diagnostic.message.startsWith("TLPS does not support 'return' statements.")) return undefined;
        const selector = returnSelector(document.getText(), document.offsetAt(diagnostic.range.start));
        if (!selector) return undefined;
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(document.positionAt(selector.start),
          document.positionAt(selector.end)), `default ${selector.name};`);
        return action(`Select '${selector.name}' as the default`, edit);
      }
      case "TLPS6004": return addRequiredField(document, diagnostic);
      case "TLPS2004": return forceInstantiation(document, diagnostic);
      case "TLPS6009": return addDiscriminator(document, diagnostic);
      case "TLPS4002": return declareUnknownStruct(document, diagnostic);
      case "TLPS4004": return repositionDefault(document, diagnostic);
      case "TLPS3001": return removeDuplicate(document, diagnostic);
      default: return undefined;
    }
  }
}

function action(title: string, edit: vscode.WorkspaceEdit): vscode.CodeAction {
  const result = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
  result.edit = edit;
  return result;
}

function addRequiredField(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction | undefined {
  const text = document.getText();
  const instance = findContainingInstantiation(text, document.offsetAt(diagnostic.range.start));
  if (!instance) return undefined;
  const structName = instance.name;
  const field = findMissingRequiredField(text, structName, instance.entries);
  if (!field) return undefined;
  const value = typeDefault(findFieldType(text, structName, field));
  const insert = instance.closeOffset;
  const prefix = instance.entries.trim().length > 0 ? ", " : "";
  const edit = new vscode.WorkspaceEdit();
  edit.insert(document.uri, document.positionAt(insert), `${prefix}${field} = ${value}`);
  return action(`Add required field '${field}'`, edit);
}

function forceInstantiation(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction | undefined {
  const text = document.getText();
  const index = document.offsetAt(diagnostic.range.start);
  const prefix = text.slice(0, index + 1);
  const match = [...prefix.matchAll(/\b([A-Za-z_]\w*)\s*\{\s*[^{}]*$/g)].at(-1);
  if (!match) return undefined;
  const brace = match.index! + match[0].lastIndexOf("{");
  if (text.slice(Math.max(0, brace - 1), brace) === "!") return undefined;
  const edit = new vscode.WorkspaceEdit();
  edit.insert(document.uri, document.positionAt(brace), "!");
  return action("Allow unknown struct fields", edit);
}

function addDiscriminator(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction | undefined {
  const text = document.getText();
  const target = discriminatorTarget(text, document.offsetAt(diagnostic.range.start));
  if (!target) return undefined;
  const entries = text.slice(target.opening + 1, target.close);
  const edit = new vscode.WorkspaceEdit();
  if (entries.trim().length > 0) {
    const indent = /^[ \t]*/.exec(entries)?.[0].length ?? 0;
    edit.replace(
      document.uri,
      new vscode.Range(document.positionAt(target.opening + 1), document.positionAt(target.opening + 1 + indent)),
      ` "$type": "${target.label}", `,
    );
  } else {
    edit.insert(document.uri, document.positionAt(target.opening + 1), `"$type": "${target.label}"`);
  }
  return action(`Add discriminator '${target.label}'`, edit);
}

function declareUnknownStruct(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction | undefined {
  const text = document.getText();
  const name = text.slice(document.offsetAt(diagnostic.range.start), document.offsetAt(diagnostic.range.end))
    .match(/[A-Za-z_]\w*/)?.[0];
  if (!name || builtinTypes.has(name)) return undefined;
  const instance = findInstantiation(text, name, diagnostic.range.start);
  if (!instance) return undefined;
  const fields = instance.entries.split(",").map((entry) => {
    const match = entry.trim().match(/^([A-Za-z_]\w*)\s*=\s*(.+)$/s);
    return match ? `  ${match[1]}: ${inferType(match[2])}` : "";
  }).filter(Boolean);
  const declaration = `struct ${name} {\n${fields.join("\n")}\n}\n\n`;
  const edit = new vscode.WorkspaceEdit();
  edit.insert(document.uri, document.positionAt(0), declaration);
  return action(`Create struct '${name}'`, edit);
}

function repositionDefault(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction | undefined {
  const text = document.getText();
  const declarations = parse(text).root.children.filter((node) => node.kind === "default-declaration");
  if (declarations.length !== 1 || diagnostic.message.includes("duplicate")) return undefined;
  const declaration = declarations[0];
  const target = declaration.children[1]?.token?.text;
  if (!target) return undefined;
  let { start, end } = declaration.span;
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  const nextLine = text.indexOf("\n", end);
  const lineEnd = nextLine < 0 ? text.length : nextLine;
  // Keep a trailing line comment with the declaration when it occupies its own line.
  if (/^[ \t]*$/.test(text.slice(lineStart, start)) && /^[ \t\r]*(?:\/\/[^\n]*)?$/.test(text.slice(end, lineEnd))) {
    start = lineStart;
    end = nextLine < 0 ? lineEnd : nextLine + 1;
  }
  const source = text.slice(start, end).replace(/\r?\n$/, "");
  const remaining = text.slice(0, start) + text.slice(end);
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  const updated = remaining + (remaining && !remaining.endsWith("\n") ? newline : "") + source + newline;
  const edit = new vscode.WorkspaceEdit();
  edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(text.length)), updated);
  return action(`Move default '${target}' to the end`, edit);
}

function removeDuplicate(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction {
  const text = document.getText();
  const start = diagnostic.range.start;
  const line = document.lineAt(start.line);
  const lineStart = document.offsetAt(new vscode.Position(start.line, 0));
  const lineEnd = document.offsetAt(new vscode.Position(start.line, line.text.length));
  let declarationStart = lineStart;
  while (declarationStart > 0 && /\s/.test(text[declarationStart - 1])) declarationStart--;
  if (declarationStart === 0 || text[declarationStart - 1] === "\n") declarationStart = lineStart;
  let declarationEnd = lineEnd;
  if (text[declarationEnd] === "\n") declarationEnd++;
  const header = text.slice(lineStart, lineEnd);
  if (/^\s*(?:struct|enum)\b/.test(header)) {
    const opening = text.indexOf("{", lineStart);
    if (opening >= 0 && opening < lineEnd) {
      const closing = findClosingBrace(text, opening);
      if (closing >= 0) {
        declarationEnd = closing + 1;
        if (text[declarationEnd] === ";") declarationEnd++;
        if (text[declarationEnd] === "\n") declarationEnd++;
      }
    }
  }
  const edit = new vscode.WorkspaceEdit();
  edit.delete(document.uri, new vscode.Range(document.positionAt(declarationStart), document.positionAt(declarationEnd)));
  return action("Remove duplicate declaration", edit);
}

function findInstantiation(text: string, name: string, before: vscode.Position): { closeOffset: number; entries: string } | undefined {
  const targetOffset = documentOffsetFromPosition(text, before);
  const prefix = text;
  const pattern = new RegExp(`\\b${escapeRegExp(name)}\\s*!?\\s*\\{`, "g");
  let match: RegExpExecArray | null;
  let selected: RegExpExecArray | undefined;
  while ((match = pattern.exec(prefix))) {
    const open = pattern.lastIndex - 1;
    const close = findClosingBrace(text, open);
    if (close >= targetOffset && match.index <= targetOffset) {
      selected = match;
    }
  }
  if (!selected) return undefined;
  const opening = selected.index + selected[0].lastIndexOf("{");
  const closeOffset = findClosingBrace(text, opening);
  return closeOffset < 0 ? undefined : { closeOffset, entries: text.slice(opening + 1, closeOffset) };
}

function findFieldType(text: string, structName: string, fieldName: string): string | undefined {
  const declaration = text.match(new RegExp(`struct\\s+${escapeRegExp(structName)}\\s*\\{([\\s\\S]*?)\\}`, "m"));
  const field = declaration?.[1].match(new RegExp(`\\b${escapeRegExp(fieldName)}\\s*:\\s*([^;\\n=]+)`));
  return field?.[1].trim();
}

function typeDefault(type?: string): string {
  if (!type) return "null";
  if (type === "string") return '""';
  if (type === "bool") return "false";
  if (/^(?:u?int(?:8|16|32|64)|float(?:32|64)|number)$/.test(type)) return "0";
  if (type.startsWith("optional<")) return "null";
  if (type.startsWith("array<") || type.startsWith("tuple<")) return "[]";
  if (type.startsWith("map<")) return "{}";
  return "null";
}

function inferType(value: string): string {
  const item = value.trim();
  if (item.startsWith('"')) return "string";
  if (item === "true" || item === "false") return "bool";
  if (/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(item)) {
    return /[.eE]/.test(item) ? "float64" : "int64";
  }
  if (item.startsWith("[")) return "array<unknown>";
  if (item.startsWith("{")) return "map<string, unknown>";
  return "string";
}

function findContainingInstantiation(
  text: string,
  offset: number,
): { name: string; closeOffset: number; entries: string } | undefined {
  const pattern = /\b([A-Za-z_]\w*)\s*!?\s*\{/g;
  let selected: { name: string; opening: number; closeOffset: number } | undefined;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const opening = pattern.lastIndex - 1;
    const closeOffset = findClosingBrace(text, opening);
    if (closeOffset >= offset && match.index <= offset &&
        (!selected || opening > selected.opening)) {
      selected = { name: match[1], opening, closeOffset };
    }
  }
  return selected && {
    name: selected.name,
    closeOffset: selected.closeOffset,
    entries: text.slice(selected.opening + 1, selected.closeOffset),
  };
}

function findMissingRequiredField(text: string, structName: string, entries: string): string | undefined {
  const declaration = text.match(new RegExp(`struct\\s+${escapeRegExp(structName)}\\s*\\{([\\s\\S]*?)\\}`));
  if (!declaration) return undefined;
  const supplied = new Set(
    [...entries.matchAll(/\b([A-Za-z_]\w*)\s*=/g)].map((match) => match[1]),
  );
  const fields = [...declaration[1].matchAll(/\b([A-Za-z_]\w*)\s*:\s*([^;}\n]+)/g)];
  return fields.find((match) => {
    const type = match[2].trim();
    return !supplied.has(match[1]) && !type.startsWith("optional<") && !type.includes("=");
  })?.[1];
}

interface DiscriminatorTarget {
  opening: number;
  close: number;
  label: string;
}

function discriminatorTarget(text: string, offset: number): DiscriminatorTarget | undefined {
  const targets: DiscriminatorTarget[] = [];
  const pattern = /\bconst\s+[A-Za-z_]\w*\s*:\s*([A-Za-z_]\w*)\s*=\s*\{/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    const opening = pattern.lastIndex - 1;
    if (offset < opening) continue;
    const close = findClosingBrace(text, opening);
    if (close < offset) continue;
    const label = matchingUnionBranch(text, match[1], text.slice(opening + 1, close));
    if (label) targets.push({ opening, close, label });
  }
  return targets.sort((left, right) => (left.close - left.opening) - (right.close - right.opening))[0];
}

function matchingUnionBranch(text: string, typeName: string, entries: string): string | undefined {
  const union = text.match(new RegExp(`type\\s+${escapeRegExp(typeName)}\\s*=\\s*([^;\\n]+)`));
  const branches = union?.[1].split("|").map((item) => item.trim())
    .filter((item) => /^[A-Za-z_]\w*$/.test(item));
  if (!branches?.length) return undefined;
  const entryNames = new Set(
    [...entries.matchAll(/(?:^|,)\s*([A-Za-z_]\w*)\s*:/g)].map((entry) => entry[1]),
  );
  let selected: { name: string; matches: number } | undefined;
  let ambiguous = false;
  for (const branch of branches) {
    const matches = structFieldNames(text, branch).filter((field) => entryNames.has(field)).length;
    if (matches > (selected?.matches ?? 0)) {
      selected = { name: branch, matches };
      ambiguous = false;
    } else if (matches > 0 && matches === selected?.matches) {
      ambiguous = true;
    }
  }
  return selected?.matches && !ambiguous ? selected.name : undefined;
}

function structFieldNames(text: string, name: string): string[] {
  const declaration = text.match(new RegExp(`struct\\s+${escapeRegExp(name)}\\s*\\{([\\s\\S]*?)\\}`));
  return [...(declaration?.[1] ?? "").matchAll(/\b([A-Za-z_]\w*)\s*:/g)].map((field) => field[1]);
}

function findClosingBrace(text: string, opening: number): number {
  let depth = 0;
  let foundOpening = false;
  for (const token of lex(text)) {
    if (token.span.start < opening) continue;
    if (!foundOpening) {
      if (token.span.start !== opening || token.kind !== "{") return -1;
      foundOpening = true;
      depth = 1;
      continue;
    }
    if (token.kind === "{") depth++;
    else if (token.kind === "}") {
      depth--;
      if (depth === 0) return token.span.start;
    }
    if (token.kind === "EOF") break;
  }
  return -1;
}

function documentOffsetFromPosition(text: string, position: vscode.Position): number {
  const lines = text.split("\n");
  let offset = 0;
  for (let line = 0; line < position.line; line++) offset += lines[line].length + 1;
  return offset + position.character;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function closestName(input: string, names: string[]): string | undefined {
  const distance = (a: string, b: string): number => {
    let row = Array.from({ length: b.length + 1 }, (_, index) => index);
    for (let i = 0; i < a.length; i++) {
      const next = [i + 1];
      for (let j = 0; j < b.length; j++) next.push(Math.min(next[j] + 1, row[j + 1] + 1,
        row[j] + (a[i].toLowerCase() === b[j].toLowerCase() ? 0 : 1)));
      row = next;
    }
    return row[b.length];
  };
  if (input.length > 128) return undefined;
  const ranked = [...new Set(names)].filter((name) => name !== input && name.length <= 128)
    .map((name) => ({ name, distance: distance(input, name) })).sort((a, b) => a.distance - b.distance);
  return ranked[0] && ranked[0].distance <= 2 && ranked[0].distance < (ranked[1]?.distance ?? Infinity)
    ? ranked[0].name : undefined;
}

/** Generate local edits. The caller checks each proposal with the native engine. */
function additionalFixes(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction[] {
  if (typeof diagnostic.code !== "string") return [];
  const source = document.getText();
  const start = document.offsetAt(diagnostic.range.start);
  const end = document.offsetAt(diagnostic.range.end);
  const make = (title: string, from: number, to: number, replacement: string): vscode.CodeAction => {
    const edit = new vscode.WorkspaceEdit();
    edit.replace(document.uri, new vscode.Range(document.positionAt(from), document.positionAt(to)), replacement);
    const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
    action.edit = edit;
    return action;
  };

  if (diagnostic.code === "TLPS2001") {
    // Native missing-token diagnostics point at the next token, often with zero width.
    const missing = /^missing (\S)(?:\.|\s|$)/.exec(diagnostic.message)?.[1];
    if (missing && ["=", ":", "[", "]", "{", "}", "<", ">", ",", ";", "|"].includes(missing)) {
      const next = source[start];
      if (next === missing) return [];
      if (missing === ",") return insertComma();
      const separator = [",", ";", "=", ":"].includes(missing) && next && !/\s/.test(next) ? " " : "";
      return [make(`Insert '${missing}'`, start, start, missing + separator)];
    }
    const between = /^expected ',' between (?:array elements|object entries|struct entries)/.test(diagnostic.message);
    if (between) return insertComma();
  }

  function insertComma(): vscode.CodeAction[] {
    const previous = lex(source).filter((token) =>
      !["WHITESPACE", "LINE_COMMENT", "BLOCK_COMMENT", "EOF"].includes(token.kind) && token.span.end <= start,
    ).at(-1);
    if (previous && /^\s*$/.test(source.slice(previous.span.end, start))) {
      const spacing = previous.span.end === start ? " " : "";
      return [make("Insert ','", previous.span.end, previous.span.end, "," + spacing)];
    }
    return [];
  }

  if (diagnostic.code === "TLPS1005" || diagnostic.code === "TLPS1006") {
    const token = lex(source).find((item) => item.error?.startsWith(
      diagnostic.code === "TLPS1005" ? "unterminated string" : "unterminated block comment",
    ) && item.span.start <= start && start <= item.span.end);
    if (!token) return [];
    const closing = diagnostic.code === "TLPS1005" ? '"' : "*/";
    // A trailing backslash would escape the inserted quote.
    if (closing === '"' && (token.text.match(/\\+$/)?.[0].length ?? 0) % 2 === 1) return [];
    return [make(`Close ${closing === '"' ? "string" : "block comment"}`, token.span.end, token.span.end, closing)];
  }

  if (diagnostic.code === "TLPS4003" || diagnostic.code === "TLPS4004") {
    if (diagnostic.code === "TLPS4004" && /final|duplicate/i.test(diagnostic.message)) return [];
    const name = source.slice(start, end);
    if (!/^[A-Za-z_]\w*$/.test(name)) return [];
    const earlier = parse(source).root.children.filter((node) =>
      node.kind === "const-declaration" && node.span.end <= start && !node.error,
    ).map((node) => node.children[1]?.token?.text).filter((item): item is string => Boolean(item));
    // Offer nearby names only. Validation also checks type compatibility.
    return [...new Set(earlier)].filter((item) => editDistance(name, item) <= 2)
      .sort((a, b) => editDistance(name, a) - editDistance(name, b)).slice(0, 8)
      .map((item) => make(`Change reference to '${item}'`, start, end, item));
  }

  if (diagnostic.code === "TLPS5002") {
    const tree = parse(source);
    const declaration = tree.root.children.find((node) => node.kind === "const-declaration" &&
      node.span.start <= start && start <= node.span.end);
    if (!declaration || declaration.children.some(isType)) return [];
    const name = declaration.children[1]?.token;
    const value = declaration.children.find((node) => node.kind === "array-value" || node.kind === "object-value");
    if (!name || !value || !/^\s*(?:\[\s*\]|\{\s*\})\s*$/.test(source.slice(value.span.start, value.span.end))) return [];
    const type = value.kind === "array-value" ? "array<any>" : "map<any>";
    return [make(`Annotate '${name.text}' as ${type}`, name.span.end, name.span.end, `: ${type}`)];
  }

  if (diagnostic.code === "TLPS3005") {
    const tree = parse(source);
    // The resolver may report the alias name instead of the repeated branch.
    const declaration = tree.root.children.find((node) =>
      node.span.start <= start && start <= node.span.end);
    if (!declaration) return [];
    const fixes: vscode.CodeAction[] = [];
    const visit = (node: SyntaxNode): void => {
      if (node.kind === "union-type") {
        const seen = new Set<string>();
        const parts = node.children;
        for (let index = 0; index < parts.length; index += 2) {
          const part = parts[index];
          const spelling = source.slice(part.span.start, part.span.end);
          if (seen.has(spelling) && index > 0) {
            const separator = parts[index - 1];
            if (/^\s*\|\s*$/.test(source.slice(separator.span.start, part.span.start)) &&
                /^\s*$/.test(source.slice(parts[index - 2].span.end, separator.span.start))) {
              fixes.push(make(`Remove duplicate union branch '${spelling}'`, parts[index - 2].span.end, part.span.end, ""));
            }
          }
          seen.add(spelling);
        }
      }
      node.children.forEach(visit);
    };
    visit(declaration);
    return fixes;
  }
  return [];
}

function isType(node: SyntaxNode): boolean {
  return node.kind === "type-name" || node.kind === "type-constructor" || node.kind === "union-type";
}

function editDistance(left: string, right: string): number {
  if (left.length > 128 || right.length > 128) return Infinity;
  let row = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 0; i < left.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < right.length; j++) {
      next.push(Math.min(next[j] + 1, row[j + 1] + 1, row[j] + Number(left[i] !== right[j])));
    }
    row = next;
  }
  return row[right.length];
}

function signature(diagnostic: EngineDiagnostic): string {
  return `${diagnostic.code ?? ""}:${diagnostic.message}`;
}

// A fix must remove a diagnostic and introduce no new diagnostic messages.
export function improvesDiagnostics(before: readonly EngineDiagnostic[], after: readonly EngineDiagnostic[]): boolean {
  if (after.length >= before.length) return false;
  const counts = new Map<string, number>();
  for (const item of before) counts.set(signature(item), (counts.get(signature(item)) ?? 0) + 1);
  for (const item of after) {
    const key = signature(item);
    const count = counts.get(key) ?? 0;
    if (!count) return false;
    counts.set(key, count - 1);
  }
  return true;
}

export class ValidatedCodeActions implements vscode.CodeActionProvider {
  private readonly cache = new Map<string, boolean>();
  constructor(private readonly provider: TlpsCodeActionProvider, private readonly engine: EngineSession) {}

  async provideCodeActions(document: vscode.TextDocument, range: vscode.Range, context: vscode.CodeActionContext,
    token: vscode.CancellationToken): Promise<vscode.CodeAction[]> {
    const version = document.version;
    const source = document.getText();
    const candidates = this.provider.provideCodeActions(document, range, context).slice(0, 12);
    if (!candidates.length || token.isCancellationRequested) return [];
    const baseline = await this.engine.analyze(source, "", version, false, true);
    if (!baseline || !baseline.diagnostics.length || token.isCancellationRequested) return [];
    const result: vscode.CodeAction[] = [];
    for (const candidate of candidates) {
      if (token.isCancellationRequested || document.version !== version) return [];
      // Commands requiring user input validate the proposed document before applying it.
      if (!candidate.edit) {
        if (candidate.command?.command === "tlps.createTypeAlias") result.push(candidate);
        continue;
      }
      if (candidate.edit.size !== 1) continue;
      const edits = candidate.edit.get(document.uri).map((edit) => ({
        start: document.offsetAt(edit.range.start), end: document.offsetAt(edit.range.end), text: edit.newText,
      })).sort((a, b) => b.start - a.start || b.end - a.end);
      if (!edits.length || edits.some((edit, index) => index > 0 && edit.end > edits[index - 1].start)) continue;
      let proposed = source;
      for (const edit of edits) proposed = proposed.slice(0, edit.start) + edit.text + proposed.slice(edit.end);
      const key = `${document.uri.toString()}\0${version}\0${proposed}`;
      let valid = this.cache.get(key);
      if (valid === undefined) {
        const snapshot = await this.engine.analyze(proposed, "", version, false, true);
        valid = Boolean(snapshot && (snapshot.schemaOrigin === "document" || snapshot.diagnostics.length) &&
          improvesDiagnostics(baseline.diagnostics, snapshot.diagnostics));
        if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value!);
        this.cache.set(key, valid);
      }
      if (valid) result.push(candidate);
    }
    return document.version === version && !token.isCancellationRequested ? result : [];
  }
}

/** Register commands used by quick fixes that require user input. */
export function registerQuickFixCommands(
  register: (id: string, fn: (...args: any[]) => Promise<unknown> | unknown) => void,
  analysis: DocumentAnalysis,
  current: (uri?: vscode.Uri) => Promise<vscode.TextDocument>,
  reviewEdit: (doc: vscode.TextDocument, version: number, text: string, title: string) => Promise<void>,
): void {
  register("createTypeAlias", async (uri: vscode.Uri, name: string) => {
    if (!/^[A-Za-z_]\w*$/.test(name)) throw new Error("Invalid type name.");
    const doc = await current(uri);
    const version = doc.version;
    const types = [...new Set([...builtinTypeNames, ...(analysis.snapshot(doc)?.schema?.types ?? []).map((t) => t.name)])];
    const type = await vscode.window.showQuickPick(types.filter((t) => t !== name), { placeHolder: `Select the type for ${name}` });
    if (type) await reviewEdit(doc, version, `type ${name} = ${type};\n${doc.getText()}`, "TLPS Type Alias");
  });
}
