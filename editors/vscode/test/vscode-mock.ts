import Module = require("node:module");

class Position {
  constructor(readonly line: number, readonly character: number) {}

  translate(lineDelta = 0, characterDelta = 0): Position {
    return new Position(this.line + lineDelta, this.character + characterDelta);
  }
}

class Range {
  constructor(readonly start: Position, readonly end: Position) {}
}

class Uri {
  constructor(readonly value: string) {}

  toString(): string {
    return this.value;
  }
}

let nextDocumentId = 0;
class TextDocument {
  readonly uri = new Uri(`untitled:tlps-${++nextDocumentId}`);
  readonly version = 1;

  constructor(readonly languageId: string, private readonly text: string) {}

  getText(range?: Range): string {
    if (!range) return this.text;
    return this.text.slice(this.offsetAt(range.start), this.offsetAt(range.end));
  }

  positionAt(offset: number): Position {
    const before = this.text.slice(0, Math.max(0, Math.min(offset, this.text.length)));
    const lines = before.split("\n");
    return new Position(lines.length - 1, lines[lines.length - 1].length);
  }

  private offsetAt(position: Position): number {
    const lines = this.text.split("\n");
    return lines.slice(0, position.line).reduce((size, line) => size + line.length + 1, 0) +
      Math.min(position.character, lines[position.line]?.length ?? 0);
  }
}

class Location {
  constructor(readonly uri: Uri, readonly range: Range) {}
}

class WorkspaceEdit {
  private readonly edits = new Map<string, Array<{ range: Range; newText: string }>>();

  get size(): number {
    return this.edits.size;
  }

  replace(uri: Uri, range: Range, newText: string): void {
    const items = this.edits.get(uri.toString()) ?? [];
    items.push({ range, newText });
    this.edits.set(uri.toString(), items);
  }

  insert(uri: Uri, position: Position, newText: string): void {
    this.replace(uri, new Range(position, position), newText);
  }

  get(uri: Uri): Array<{ range: Range; newText: string }> {
    return this.edits.get(uri.toString()) ?? [];
  }
}

class CodeAction {
  edit?: WorkspaceEdit;

  constructor(readonly title: string, readonly kind: string) {}
}

class TreeItem {
  command?: unknown;
  description?: string;
  contextValue?: string;

  constructor(readonly label: string, readonly collapsibleState: number) {}
}

class DocumentSymbol {
  children: DocumentSymbol[] = [];

  constructor(
    readonly name: string,
    readonly detail: string,
    readonly kind: number,
    readonly range: Range,
    readonly selectionRange: Range,
  ) {}
}

class FoldingRange {
  constructor(readonly start: number, readonly end: number, readonly kind?: number) {}
}

class SelectionRange {
  constructor(readonly range: Range, readonly parent?: SelectionRange) {}
}

class EventEmitter {
  readonly event = () => ({ dispose() {} });
  fire(): void {}
  dispose(): void {}
}

class SemanticTokensBuilder {
  readonly data: number[] = [];
  private previousLine = 0;
  private previousCharacter = 0;

  constructor(_legend?: unknown) {}

  push(line: number, character: number, length: number, type: number, modifiers: number): void {
    this.data.push(
      line - this.previousLine,
      line === this.previousLine ? character - this.previousCharacter : character,
      length,
      type,
      modifiers,
    );
    this.previousLine = line;
    this.previousCharacter = character;
  }

  build(): { data: number[] } {
    return { data: this.data };
  }
}

class SemanticTokensLegend {
  constructor(readonly tokenTypes: string[], readonly tokenModifiers: string[]) {}
}

const noopDisposable = { dispose() {} };
let activeTextEditor: unknown;
const moduleLoader = Module as unknown as {
  _load: (request: string, parent: NodeModule | undefined, isMain: boolean) => unknown;
};
const vscode = {
  Position,
  Range,
  Location,
  WorkspaceEdit,
  CodeAction,
  CodeActionKind: { QuickFix: "quickfix" },
  CodeActionTriggerKind: { Invoke: 1, Automatic: 2 },
  TreeItem,
  DocumentSymbol,
  FoldingRange,
  SelectionRange,
  EventEmitter,
  SemanticTokensBuilder,
  SemanticTokensLegend,
  TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  FoldingRangeKind: { Comment: 1 },
  CompletionItemKind: {
    EnumMember: 1,
    Class: 2,
    Field: 3,
  },
  InlayHintKind: { Type: 1, Parameter: 2 },
  TextEditorRevealType: { InCenter: 1 },
  SymbolKind: {
    Struct: 1,
    TypeParameter: 2,
    Enum: 3,
    Constant: 4,
    Property: 5,
    Field: 6,
    EnumMember: 7,
  },
  workspace: {
    openTextDocument: async (options: { language: string; content: string }) =>
      new TextDocument(options.language, options.content),
    onDidChangeTextDocument: () => noopDisposable,
  },
  window: {
    get activeTextEditor() { return activeTextEditor; },
    showTextDocument: async (document: TextDocument) => {
      const editor = { document, selection: undefined, revealRange() {} };
      activeTextEditor = editor;
      return editor;
    },
    onDidChangeActiveTextEditor: () => noopDisposable,
    showInformationMessage: async () => undefined,
  },
  env: { clipboard: { writeText: async () => undefined } },
  commands: { executeCommand: async () => [] },
};

const loader = moduleLoader._load;
moduleLoader._load = function (request: string, parent: NodeModule | undefined, isMain: boolean): unknown {
  if (request === "vscode") return vscode;
  return loader(request, parent, isMain);
};
