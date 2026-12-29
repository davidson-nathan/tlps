# TLPS for Visual Studio Code

Edit and validate Typed Language for Portable Schemas (`.tlps`) files directly
in VS Code. Explore schemas, resolve errors with Quick Fixes, and inspect or
compare documents without leaving the editor.

## Installation

Install [TLPS from the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=nathansan.tlps)
or run

```sh
code --install-extension nathansan.tlps
```

Alternatively, download the VSIX for your platform from
[GitHub Releases](https://github.com/davidson-nathan/tlps/releases) and run
**Extensions: Install from VSIX...** in the Command Palette.

Requires VS Code 1.150 or newer. Supported platforms are Linux x64 and arm64
(glibc), macOS x64 and arm64, and Windows x64. Musl Linux is unsupported.

## Get started

1. Open a `.tlps` file or create one with the example below.
2. Review errors in the **Problems** view as you edit.
3. Select the **TLPS** activity bar icon to open **Schema Explorer**.

```tlps
struct Server {
    host: string = "localhost";
    port: uint16 = 8080;
}

const server = Server{host = "example.com"};
default server;
```

The extension bundles its language engine for validation and editing. The
optional `tlps` CLI enables queries and JSON previews and exports. See
[Set up the CLI](#set-up-the-cli) to enable those features.

## Feature highlights and improvements

- **Smarter Quick Fixes** suggest corrections for missing fields, misspelled
  types or names, missing punctuation, unterminated strings or comments, and
  some union errors. Suggestions are checked with the engine before they are
  offered. Use **Quick Fix** from the lightbulb or press Ctrl+. (Cmd+. on macOS).
- **Fix All** can correct unambiguous type-name mistakes across the document.
  Some fixes need your input, such as choosing a type for a new alias.
- **Context-aware completion** prioritizes required struct fields and suggests
  declared constants for default selectors.
- **Schema Explorer** lets you search, filter, and expand structs, enums,
  unions, and aliases. Select a member to navigate to its declaration when
  available.
- **Document tools** support comparison, merging, value editing, and default
  selection. Changes to the active document are validated and shown in a diff
  for review before application.
- **Query Playground** runs queries against the current text, including unsaved
  changes. It supports document, schema, and default-value input, recent
  queries, optional automatic execution, and JSON or TLPS output.

## Edit and navigate

Syntax and semantic highlighting, snippets, hover, signature help, inlay hints,
folding, and selection ranges are available while editing. Type a snippet
prefix such as `tlps-struct` or `tlps-const` to insert a declaration.

Use **Go to Definition**, **Find All References**, or **Rename Symbol** for
symbols in the current document. Field navigation distinguishes fields belonging
to different structs. **Go to Symbol in Workspace** searches declarations and
members across TLPS files. It scans up to 5,000 files, skipping files larger
than 2 MiB and common build or dependency directories.

The Problems view includes diagnostic categories and links to related
declarations when available. Run **TLPS: Validate Document** to request
validation explicitly.

To copy a type's canonical label, select it in Schema Explorer or place the
cursor on it in the editor and run **TLPS: Copy Canonical Schema**. The copied
label describes the type; it does not include a full declaration.

## Format and manage documents

Run these commands from the Command Palette.

| Command | Purpose |
| --- | --- |
| **TLPS: Format Document** | Formats with editor indentation settings and preserves comments. |
| **TLPS: Preview Canonical Document** | Opens canonical output without changing the source. |
| **TLPS: Format Canonical** | Shows a diff before applying canonical formatting, which removes comments. |
| **TLPS: Inspect Document** | Shows validation status, declaration counts, and the default selector. |
| **TLPS: Compare Documents** | Reports differences in canonical declarations and values. |
| **TLPS: Merge Documents** | Adds nonconflicting declarations and previews the validated result. |
| **TLPS: Edit Value** | Sets a value, adds a field, or deletes a collection entry through a validated diff. |
| **TLPS: Set Default Value** | Selects a constant as the default through a validated diff. |

Comparison ignores comments and layout. Differences in number spellings or
ordering within values may still appear. A merge stops when declaration names
or default selectors conflict.

## Query and export data

With a trusted workspace and the CLI configured, open a TLPS document and run
**TLPS: Open Query Playground**.

1. Choose **Document values**, **Schema**, or **Default value** as the input.
2. Enter a query such as `.server.port` and select **Run query**, or press
   Ctrl+Enter (Cmd+Enter on macOS).
3. Choose an output format and use **Open preview** or **Export**. Enable
   **Run automatically** to rerun after changes.

For quick access, use **TLPS: Preview JSON**, **TLPS: Preview Named Value**,
**TLPS: Preview Default Value**, **TLPS: Export JSON**, or **TLPS: Copy JSON**.
CodeLens shortcuts above constants also open previews, run queries, copy JSON,
or set the default.

JSON queries can return multiple results. TLPS output requires a single result
whose type identity and dependencies can be preserved. To retain the complete
document and its declarations, use **TLPS: Preview Canonical Document**.
JSON may omit schema and type identity information.

## Set up the CLI

Place a compatible `tlps` executable on the extension host's PATH, or set
`tlps.cli.path` to its absolute path in **Settings**. The extension checks for
TLPS specification 0.3.x. Automatic discovery excludes executables inside the
workspace.

From a repository checkout, run `make build-cli` to build the CLI. The default
output is `bin/tlps`. Set `tlps.cli.path` to its absolute path if it is
outside PATH.

For Remote SSH, containers, or other remote sessions, the CLI must be available
on the remote extension host. CLI operations are disabled in untrusted
workspaces. Editing and validation remain available.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `tlps.cli.path` | `""` | Absolute CLI executable path. Empty searches PATH. |
| `tlps.cli.timeoutMs` | `10000` | Maximum CLI operation time in milliseconds. |
| `tlps.cli.maxOutputBytes` | `8388608` | Maximum combined CLI stdout and stderr size in bytes. |
| `tlps.engine.maxDocumentBytes` | `131072` | Maximum UTF-8 document size for native analysis. |

CLI settings are machine-scoped. Syntax-based editor features have a separate
2 MiB limit. Increase the native analysis limit if your documents require it.

## Troubleshooting

- **Queries are unavailable:** Run **TLPS: Show Engine and CLI Information**
  to check CLI discovery and compatibility. Confirm the workspace is trusted.
- **A large file has limited features:** Check the native analysis limit and
  the 2 MiB syntax limit above.
- **The engine reports an error:** Run **TLPS: Show Engine Status** to open
  the output channel. Use **TLPS: Restart Engine** when the engine is idle.
- **Need CLI syntax help:** Run **TLPS: Show CLI Help**.

## Develop the extension

From the repository root, install development dependencies and build a VSIX
for the host platform.

```sh
npm ci --prefix editors/vscode
make package-vscode
```

Packages are written to `dist/vscode/<target>/`. Select a target with
`make package-vscode VS_CODE_TARGET=linux-x64`. To package all targets, use
`VS_CODE_TARGET=all` when native prebuilds for all five platforms are available.

Run `npm --prefix editors/vscode run watch` for watch mode. Run
`make test-vscode` for unit tests or `make test-vscode HOST=1` for
extension-host tests with VS Code installed.

[CLI guide](https://github.com/davidson-nathan/tlps/blob/main/docs/tlps-cli.md) ·
[Language specification](https://github.com/davidson-nathan/tlps/blob/main/docs/tlps-language-specification.md) ·
[Report an issue](https://github.com/davidson-nathan/tlps/issues)

## Command reference

| Command | Identifier |
| --- | --- |
| TLPS: Show CLI Help | `tlps.cliHelp` |
| TLPS: Copy JSON | `tlps.copyJson` |
| TLPS: Expand Schema Explorer | `tlps.schemaExpand` |
| TLPS: Set Default Value | `tlps.setDefault` |
| TLPS: Open Query Playground | `tlps.query` |
| TLPS: Preview JSON | `tlps.previewJson` |
| TLPS: Export JSON | `tlps.exportJson` |
| TLPS: Preview Named Value | `tlps.previewNamed` |
| TLPS: Preview Default Value | `tlps.previewDefault` |
| TLPS: Preview Canonical Document | `tlps.canonicalPreview` |
| TLPS: Format Canonical | `tlps.formatCanonical` |
| TLPS: Inspect Document | `tlps.inspect` |
| TLPS: Search Schema | `tlps.schemaSearch` |
| TLPS: Filter Schema Explorer | `tlps.schemaFilter` |
| TLPS: Show Engine and CLI Information | `tlps.engineInfo` |
| TLPS: Compare Documents | `tlps.compare` |
| TLPS: Merge Documents | `tlps.merge` |
| TLPS: Edit Value | `tlps.editValue` |
| TLPS: Validate Document | `tlps.validate` |
| TLPS: Format Document | `tlps.format` |
| TLPS: Copy Canonical Schema | `tlps.copyCanonical` |
| TLPS: Show Engine Status | `tlps.showEngineStatus` |
| TLPS: Restart Engine | `tlps.restartEngine` |

The editor offers `QuickFix` actions for supported diagnostics, including
`TLPS2004` (instantiation), `TLPS3001` (duplicate declarations),
`TLPS4002` (unknown struct), `TLPS4004` (default placement),
`TLPS6004` (required fields), and `TLPS6009` (discriminators).
The Schema Explorer exposes types and members.

Supported VSIX targets are `linux-x64`, `linux-arm64`, `darwin-x64`,
`darwin-arm64`, and `win32-x64`.

## Source layout

Production TypeScript lives in `src/` and compiles to `out/`. Tests live in
`test/` and compile separately to `out-test/` using `tsconfig.test.json`.
Run `npm test` from this directory after preparing the native bindings.
The extension-host test entry is available through `npm run test:host`.
