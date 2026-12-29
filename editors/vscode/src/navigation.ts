import * as vscode from "vscode";
import { parse, type SyntaxNode, type SyntaxTree } from "./syntax";
import { syntaxSizeAllowed } from "./engine";
import { builtinTypes } from "./type-vocabulary";

interface NameSite {
  name: string;
  span: { start: number; end: number };
  declaration: boolean;
  namespace: "type" | "value" | "field" | "member";
  owner?: string;
  quoted?: boolean;
}

const reservedNames = new Set(["const", "struct", "type", "enum", "default", "true", "false", "null"]);

function tokenSite(node: SyntaxNode | undefined, declaration: boolean, namespace: NameSite["namespace"],
  owner?: string, allowQuoted = false): NameSite | undefined {
  const token = node?.token ?? node?.children[0]?.token;
  if (!token) return undefined;
  if (token.kind === "IDENT") return { name: token.text, span: token.span, declaration, namespace, owner };
  if (allowQuoted && token.kind === "STRING") {
    try {
      const name: unknown = JSON.parse(token.text);
      if (typeof name === "string") return { name, span: token.span, declaration, namespace, owner, quoted: true };
    } catch { /* TLPS has additional escapes that cannot be safely rewritten as JSON. */ }
  }
  return undefined;
}

function nameSites(tree: SyntaxTree): NameSite[] {
  const sites: NameSite[] = [];
  const add = (site: NameSite | undefined): void => { if (site) sites.push(site); };
  const structs = new Map<string, Map<string, SyntaxNode>>();
  const aliases = new Map<string, string>();
  const name = (node?: SyntaxNode) => node?.token?.text ?? node?.children[0]?.token?.text;
  const directType = (node: SyntaxNode): string | undefined => {
    const type = node.children.find((child) => child.kind === "type-name");
    return type ? name(type) : undefined;
  };
  for (const node of tree.root.children) {
    const id = name(node.children[1]);
    if (!id) continue;
    if (node.kind === "struct-declaration") {
      structs.set(id, new Map(node.children.filter((child) => child.kind === "struct-field")
        .map((field) => [name(field.children[0]) ?? "", field])));
    } else if (node.kind === "type-declaration") {
      const target = directType(node);
      if (target) aliases.set(id, target);
    }
  }
  const structOf = (type?: string): string | undefined => {
    const seen = new Set<string>();
    while (type && !seen.has(type)) {
      if (structs.has(type)) return type;
      seen.add(type);
      type = aliases.get(type);
    }
    return undefined;
  };
  const visit = (node: SyntaxNode, expected?: string, owner?: string): void => {
    switch (node.kind) {
      case "const-declaration": {
        add(tokenSite(node.children[1], true, "value"));
        const type = directType(node);
        const equals = node.children.findIndex((child) => child.token?.kind === "=");
        node.children.forEach((child, index) => visit(child, index === equals + 1 ? type : undefined));
        return;
      }
      case "struct-declaration": {
        const type = name(node.children[1]);
        add(tokenSite(node.children[1], true, "type"));
        node.children.forEach((child) => visit(child, undefined, type));
        return;
      }
      case "enum-declaration": {
        const type = name(node.children[1]);
        add(tokenSite(node.children[1], true, "type"));
        node.children.forEach((child) => visit(child, undefined, type));
        return;
      }
      case "type-declaration":
        add(tokenSite(node.children[1], true, "type"));
        break;
      case "struct-field":
        add(tokenSite(node.children[0], true, "field", owner));
        node.children.forEach((child) => visit(child, directType(node)));
        return;
      case "enum-member":
        add(tokenSite(node.children[0], true, "member", owner));
        return;
      case "default-declaration":
        add(tokenSite(node.children[1], false, "value"));
        return;
      case "type-name": {
        const site = tokenSite(node.children[0], false, "type");
        if (site && !builtinTypes.has(site.name)) add(site);
        return;
      }
      case "reference":
        add(tokenSite(node.children[0], false, "value"));
        return;
      case "struct-value":
      case "forced-instantiation": {
        add(tokenSite(node.children[0], false, "type"));
        const type = structOf(name(node.children[0]));
        node.children.filter((child) => child.kind === "struct-entry").forEach((child) => visit(child, undefined, type));
        return;
      }
      case "object-value":
        node.children.filter((child) => child.kind === "object-entry").forEach((child) => visit(child, undefined, structOf(expected)));
        return;
      case "object-entry":
      case "struct-entry": {
        const site = tokenSite(node.children[0], false, "field", owner, true);
        const field = site && owner ? structs.get(owner)?.get(site.name) : undefined;
        if (field) add(site);
        if (node.children[2]) visit(node.children[2], field ? directType(field) : undefined);
        return;
      }
    }
    node.children.forEach((child) => visit(child));
  };
  visit(tree.root);
  return sites;
}

function siteAt(sites: NameSite[], offset: number): NameSite | undefined {
  return sites.find((site) => site.span.start <= offset && offset < site.span.end);
}

function matches(sites: NameSite[], target: NameSite): NameSite[] {
  return sites.filter((site) => site.name === target.name && site.namespace === target.namespace && site.owner === target.owner);
}

function range(document: vscode.TextDocument, site: NameSite): vscode.Range {
  return new vscode.Range(document.positionAt(site.span.start), document.positionAt(site.span.end));
}

function contextAt(document: vscode.TextDocument, position: vscode.Position): { sites: NameSite[]; site: NameSite } | undefined {
  const source = document.getText();
  if (!syntaxSizeAllowed(source)) return undefined;
  const sites = nameSites(parse(source));
  const site = siteAt(sites, document.offsetAt(position));
  return site ? { sites, site } : undefined;
}

export class TlpsDefinitionProvider implements vscode.DefinitionProvider {
  provideDefinition(document: vscode.TextDocument, position: vscode.Position): vscode.Location[] {
    const context = contextAt(document, position);
    if (!context) return [];
    return matches(context.sites, context.site).filter((site) => site.declaration)
      .map((site) => new vscode.Location(document.uri, range(document, site)));
  }
}

export class TlpsReferenceProvider implements vscode.ReferenceProvider {
  provideReferences(document: vscode.TextDocument, position: vscode.Position, context: vscode.ReferenceContext): vscode.Location[] {
    const target = contextAt(document, position);
    if (!target) return [];
    const sites = matches(target.sites, target.site);
    if (!sites.some((site) => site.declaration)) return [];
    return sites.filter((site) => context.includeDeclaration || !site.declaration)
      .map((site) => new vscode.Location(document.uri, range(document, site)));
  }
}

export class TlpsRenameProvider implements vscode.RenameProvider {
  prepareRename(document: vscode.TextDocument, position: vscode.Position): vscode.Range | { range: vscode.Range; placeholder: string } | undefined {
    const context = contextAt(document, position);
    if (!context || !matches(context.sites, context.site).some((site) => site.declaration)) return undefined;
    return { range: range(document, context.site), placeholder: context.site.name };
  }

  provideRenameEdits(document: vscode.TextDocument, position: vscode.Position, newName: string): vscode.WorkspaceEdit | undefined {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(newName) || reservedNames.has(newName)) return undefined;
    const context = contextAt(document, position);
    if (!context) return undefined;
    const { sites, site } = context;
    const matching = matches(sites, site);
    if (!matching.some((candidate) => candidate.declaration)) return undefined;
    if (site.namespace === "type" && builtinTypes.has(newName)) return undefined;
    const topLevel = (entry: NameSite) => entry.namespace === "type" || entry.namespace === "value";
    if (sites.some((candidate) => candidate.declaration &&
        (candidate.namespace === site.namespace || (topLevel(candidate) && topLevel(site))) &&
        candidate.owner === site.owner && candidate.name === newName && candidate.name !== site.name)) return undefined;
    const edit = new vscode.WorkspaceEdit();
    for (const candidate of matching) {
      edit.replace(document.uri, range(document, candidate), candidate.quoted ? JSON.stringify(newName) : newName);
    }
    return edit;
  }
}
