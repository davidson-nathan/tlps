import assert from "node:assert/strict";
import test from "node:test";
import "./vscode-mock";
import * as vscode from "vscode";
import type { DocumentAnalysis } from "../src/analysis";
import { SchemaViewProvider } from "../src/schema-view";

test("schema explorer exposes schema types and their fields for the active TLPS editor", async () => {
  const document = await vscode.workspace.openTextDocument({
    language: "tlps",
    content: "struct Point { x: i32; label: string }",
  });
  await vscode.window.showTextDocument(document);
  const analysis = {
    snapshot: () => ({
      version: document.version,
      diagnostics: [],
      schema: {
        types: [{
          kind: "struct",
          name: "Point",
          label: "Point",
          fields: [
            { name: "x", type: "i32", required: true, optional: false, hasDefault: false },
            { name: "label", type: "string", required: false, optional: false, hasDefault: true },
          ],
          members: [],
          branches: [],
          branchLabels: [],
          requiresDiscriminator: false,
        }],
      },
    }),
  } as unknown as DocumentAnalysis;
  const provider = new SchemaViewProvider(analysis);
  try {
    const types = provider.getChildren();
    assert.equal(types.length, 1);
    assert.equal(types[0].label, "Point: Point");
    assert.equal(types[0].collapsibleState, vscode.TreeItemCollapsibleState.Collapsed);
    const fields = provider.getChildren(types[0]);
    assert.deepEqual(fields.map((field) => field.label), ["x: i32", "label: string (default)"]);
    assert.equal(fields[0].command?.command, "tlps.schema.reveal");
  } finally {
    provider.dispose();
  }
});
