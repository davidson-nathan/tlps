import * as vscode from "vscode";
import { lex } from "./lexer";
import { builtinTypes } from "./type-vocabulary";

export const quickFixCodes = new Set([
  "TLPS6004",
  "TLPS2004",
  "TLPS6009",
  "TLPS4002",
  "TLPS4004",
  "TLPS3001",
]);

export class TlpsCodeActionProvider implements vscode.CodeActionProvider {
  provideCodeActions(
    document: vscode.TextDocument,
    _range: vscode.Range,
    context: vscode.CodeActionContext,
  ): vscode.CodeAction[] {
    const actions: vscode.CodeAction[] = [];
    for (const diagnostic of context.diagnostics) {
      if (typeof diagnostic.code !== "string" || !quickFixCodes.has(diagnostic.code)) continue;
      const action = this.actionFor(document, diagnostic);
      if (action) actions.push(action);
    }
    return actions;
  }

  private actionFor(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): vscode.CodeAction | undefined {
    switch (diagnostic.code) {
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
  const declaration = text.match(/^\s*default\s+([A-Za-z_]\w*)\s*;?\s*$/m);
  if (!declaration || diagnostic.message.includes("duplicate")) return undefined;
  const target = declaration[1];
  const targetPattern = new RegExp(`^\\s*const\\s+${escapeRegExp(target)}\\b[^\\n]*(?:\\n|$)`, "m");
  const targetMatch = targetPattern.exec(text);
  if (!targetMatch) return undefined;
  const lineStart = text.lastIndexOf("\n", declaration.index!) + 1;
  const lineEnd = text.indexOf("\n", declaration.index! + declaration[0].length);
  const end = lineEnd < 0 ? text.length : lineEnd + 1;
  const source = text.slice(lineStart, end);
  const remaining = text.slice(0, lineStart) + text.slice(end);
  const targetEnd = targetMatch.index! + targetMatch[0].length - (end <= targetMatch.index! ? source.length : 0);
  const edit = new vscode.WorkspaceEdit();
  edit.delete(document.uri, new vscode.Range(document.positionAt(lineStart), document.positionAt(end)));
  edit.insert(document.uri, document.positionAt(targetEnd), `${targetEnd > 0 && remaining[targetEnd - 1] !== "\n" ? "\n" : ""}${source.trim()}\n`);
  return action(`Move default after '${target}'`, edit);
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
