# TLPS for Visual Studio Code

The TLPS extension adds language support for `.tlps` documents in Visual Studio
Code. It registers the `tlps` language, syntax grammar, language configuration,
light and dark editor-tab icons, snippets, semantic tokens, and a TLPS activity
bar container with a Schema Explorer.

The extension requires Visual Studio Code `^1.150.0`. Its manifest declares
workspace extension placement and support for untrusted workspaces. The
extension package includes native runtimes for Linux x64 and arm64 with glibc,
macOS x64 and arm64, and Windows x64. Musl Linux and other platform/architecture
combinations are not supported.

## Install

Install the TLPS extension from a VSIX built for your platform. From the
repository root, `make package-vscode` creates a VSIX for the host platform.
For an explicit target, run:

```sh
make package-vscode VS_CODE_TARGET=linux-x64
```

Supported values are `linux-x64`, `linux-arm64`, `darwin-x64`, `darwin-arm64`,
and `win32-x64`. Install the resulting file from
`build/packages/vscode/<target>/` with Visual Studio Code's **Install from
VSIX...** command. Use the matching target for the VS Code host.

If another extension has claimed `.tlps` files, set the language explicitly:

```json
{
  "files.associations": {
    "*.tlps": "tlps"
  }
}
```

The extension contributes per-file light and dark tab icons. It does not
contribute a file icon theme, so folder and file-list icons depend on the
selected theme and competing file associations may affect which language
features are active.

## Language features

The extension provides:

- Syntax highlighting, language-aware bracket and comment configuration, and
  TLPS snippets.
- Semantic tokens, document symbols, folding ranges, and selection ranges.
- Completions, hover information, signature help, and inlay hints.
- Go to definition, find references, and rename.
- Document formatting, validation diagnostics, and quick fixes.
- A Schema Explorer for the active TLPS document. It lists struct, enum, and
  union schema types and their fields, members, or branches. Selecting a type
  reveals its declaration; selecting a detail navigates to that name.

The **TLPS** activity bar contains the **Schema Explorer**, shown when a TLPS
editor is active. The editor title offers **TLPS: Validate Document**. The
editor context menu offers **Quick Fix** and **TLPS: Copy Canonical Schema**.
Quick Fix is the VS Code `QuickFix` action kind, and is available for supported
diagnostics only:

| Diagnostic | Quick fix |
|---|---|
| `TLPS6004` | Add the missing required field, using a type-based default value. |
| `TLPS2004` | Allow unknown struct fields by adding `!` to the instantiation. |
| `TLPS6009` | Add the expected union discriminator. |
| `TLPS4002` | Create a struct declaration from the instantiation's fields. |
| `TLPS4004` | Move the default selector after its target declaration. |
| `TLPS3001` | Remove the duplicate declaration. |

The command palette exposes these commands:

| Command | Behavior |
|---|---|
| `TLPS: Validate Document` (`tlps.validate`) | Validate the active TLPS document and report a success message when no diagnostics are found. |
| `TLPS: Format Document` (`tlps.format`) | Run VS Code's document-format command for the active TLPS document. |
| `TLPS: Copy Canonical Schema` (`tlps.copyCanonical`) | Copy the selected schema type, or a type selected in the Schema Explorer, to the clipboard. |
| `TLPS: Show Engine Status` (`tlps.showEngineStatus`) | Show the TLPS Engine output channel. |
| `TLPS: Restart Engine` (`tlps.restartEngine`) | Request an engine restart, unless the engine is busy or throttled. |

Schema Explorer entries also use the internal `tlps.schema.reveal` command to
navigate to their declaration or detail name.

Copy Canonical Schema needs a selected schema type in the editor or a selected
type in the Schema Explorer. Without one, the extension asks the user to select
a schema type. Formatting leaves syntactically incomplete documents unchanged.

## Settings

| Setting | Default | Description |
|---|---:|---|
| `tlps.engine.maxDocumentBytes` | `131072` | Maximum UTF-8 document size analyzed by the TLPS engine. Minimum: `1`. |

Validation and analysis are skipped when the document exceeds this byte limit.
The extension displays an informational diagnostic at the start of the
document. Raise the setting only when larger documents should be analyzed.
Syntax-based editor features have a separate fixed 2 MiB UTF-8 size limit.
Word-based suggestions are disabled by default for TLPS documents.

## Development and packaging

See [Extension development](DEVELOPMENT.md) for development dependencies,
compilation, test commands, platform packaging, and release prerequisites.
