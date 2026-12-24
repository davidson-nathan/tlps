import * as vscode from "vscode";
import { parse, type SyntaxNode, type SyntaxTree } from "./syntax";
import { syntaxSizeAllowed } from "./engine";
import { builtinTypes } from "./type-vocabulary";

interface NameSite {
  name: string;
  span: { start: number; end: number };
  declaration: boolean;
  namespace: "type" | "value" | "field" | "member";
}

const reservedNames = new Set(["const", "struct", "type", "enum", "default", "true", "false", "null"]);
function tokenSite(
  node: SyntaxNode | undefined,
  declaration: boolean,
  namespace: NameSite["namespace"],
): NameSite | undefined {
  const token = node?.token ?? node?.children[0]?.token;
  return token?.kind === "IDENT"
    ? { name: token.text, span: token.span, declaration, namespace }
    : undefined;
}

function nameSites(tree: SyntaxTree): NameSite[] {
  const sites: NameSite[] = [];
  const add = (site: NameSite | undefined) => {
    if (site) sites.push(site);
  };
  const visit = (node: SyntaxNode): void => {
    switch (node.kind) {
      case "const-declaration":
        add(tokenSite(node.children[1], true, "value"));
        break;
      case "struct-declaration":
        add(tokenSite(node.children[1], true, "type"));
        break;
      case "type-declaration":
        add(tokenSite(node.children[1], true, "type"));
        break;
      case "enum-declaration":
        add(tokenSite(node.children[1], true, "type"));
        break;
      case "struct-field":
        add(tokenSite(node.children[0], true, "field"));
        break;
      case "enum-member":
        add(tokenSite(node.children[0], true, "member"));
        break;
      case "default-declaration":
        add(tokenSite(node.children[1], false, "type"));
        break;
      case "type-name": {
        const site = tokenSite(node.children[0], false, "type");
        if (site && !builtinTypes.has(site.name)) add(site);
        return;
      }
      case "reference":
        add(tokenSite(node.children[0], false, "value"));
        return;
      case "object-entry":
      case "struct-entry":
        add(tokenSite(node.children[0], false, "field"));
        break;
      case "struct-value":
      case "forced-instantiation":
      case "struct-value":
        add(tokenSite(node.children[0], false, "type"));
        break;
    }
    node.children.forEach(visit);
  };
  visit(tree.root);
  return sites;
}

function siteAt(tree: SyntaxTree, offset: number): NameSite | undefined {
  return nameSites(tree).find((site) => site.span.start <= offset && offset < site.span.end);
}

function matchingSites(tree: SyntaxTree, target: NameSite): NameSite[] {
  return nameSites(tree).filter((site) =>
    site.name === target.name && site.namespace === target.namespace);
}

function range(document: vscode.TextDocument, site: NameSite): vscode.Range {
  return new vscode.Range(document.positionAt(site.span.start), document.positionAt(site.span.end));
}

export class TlpsDefinitionProvider implements vscode.DefinitionProvider {
  provideDefinition(document: vscode.TextDocument, position: vscode.Position): vscode.Location[] {
    const source = document.getText();
    if (!syntaxSizeAllowed(source)) return [];
    const tree = parse(source);
    const site = siteAt(tree, document.offsetAt(position));
    if (!site) return [];
    return matchingSites(tree, site)
      .filter((candidate) => candidate.declaration)
      .map((candidate) => new vscode.Location(document.uri, range(document, candidate)));
  }
}

export class TlpsReferenceProvider implements vscode.ReferenceProvider {
  provideReferences(
    document: vscode.TextDocument,
    position: vscode.Position,
    context: vscode.ReferenceContext,
  ): vscode.Location[] {
    const source = document.getText();
    if (!syntaxSizeAllowed(source)) return [];
    const tree = parse(source);
    const site = siteAt(tree, document.offsetAt(position));
    if (!site) return [];
    return matchingSites(tree, site)
      .filter((candidate) => context.includeDeclaration || !candidate.declaration)
      .map((candidate) => new vscode.Location(document.uri, range(document, candidate)));
  }
}

export class TlpsRenameProvider implements vscode.RenameProvider {
  prepareRename(
    document: vscode.TextDocument,
    position: vscode.Position,
  ): vscode.Range | { range: vscode.Range; placeholder: string } | undefined {
    const source = document.getText();
    if (!syntaxSizeAllowed(source)) return undefined;
    const tree = parse(source);
    const site = siteAt(tree, document.offsetAt(position));
    if (!site || !matchingSites(tree, site).some((candidate) => candidate.declaration)) return undefined;
    return { range: range(document, site), placeholder: site.name };
  }

  provideRenameEdits(
    document: vscode.TextDocument,
    position: vscode.Position,
    newName: string,
  ): vscode.WorkspaceEdit | undefined {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(newName) || reservedNames.has(newName)) return undefined;
    const source = document.getText();
    if (!syntaxSizeAllowed(source)) return undefined;
    const tree = parse(source);
    const site = siteAt(tree, document.offsetAt(position));
    if (!site || !matchingSites(tree, site).some((candidate) => candidate.declaration)) return undefined;
    if (site.namespace === "type" && builtinTypes.has(newName)) return undefined;
    if (nameSites(tree).some((candidate) => candidate.declaration &&
        candidate.namespace === site.namespace && candidate.name === newName &&
        candidate.name !== site.name)) return undefined;
    const edit = new vscode.WorkspaceEdit();
    for (const candidate of matchingSites(tree, site)) {
      edit.replace(document.uri, range(document, candidate), newName);
    }
    return edit;
  }
}
