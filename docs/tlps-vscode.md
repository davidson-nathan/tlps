# TLPS in Visual Studio Code

The TLPS extension provides language assistance for `.tlps` files, including
validation, completion, navigation, formatting, and a Schema Explorer. The
[extension guide](../editors/vscode/README.md) lists commands and settings.

## Getting started

Install the platform-specific VSIX using **Extensions: Install from VSIX...**.
Build one from the repository with `make package-vscode`. Open a TLPS document
and use the command palette to access TLPS commands.

The extension includes a native engine. To use the Query Playground or JSON
preview and export, install the TLPS CLI or build it with `make build-cli`.
Set `tlps.cli.path` to the absolute executable path if it is not on PATH.
CLI operations require a trusted workspace and a compatible 0.3.x
specification version.

## Language intelligence

Use the Outline or **Go to Symbol in Workspace** to find declarations.
Definitions, references and rename resolve names within the current TLPS
document. Struct fields are matched to their owning type. Hover, contextual
completions, folding, selection ranges, highlighting and formatting are
available while editing.

The Problems view shows diagnostic categories and related declaration
locations when available. Quick fixes are checked against the native engine
before being offered. Fixes requiring input are validated before application.

## Common workflows

- **Format Document** preserves comments and uses editor indentation settings.
  **Format Canonical** removes comments and presents a diff for review.
  **Preview Canonical Document** leaves the source unchanged.
- **Open Query Playground** runs queries against the current unsaved text.
  Select JSON or TLPS output, run automatically if desired, and export results
  through the Save dialog. JSON queries can produce a stream of results.
- **Preview Named Value** and **Preview Default Value** inspect individual
  values. CodeLens actions provide shortcuts above constants.
- Use the Schema Explorer toolbar to search and filter types. Select a type
  or member to navigate to its declaration.
- **Compare Documents** reports canonical declaration differences. **Merge
  Documents** combines nonconflicting declarations and validates the result
  before offering a diff for approval.
- **Edit Value** and **Set Default Value** validate proposed changes and open
  a diff before applying them.

## Limits and compatibility

CLI output and execution time are bounded by the machine-scoped
`tlps.cli.maxOutputBytes` and `tlps.cli.timeoutMs` settings. Native analysis
uses `tlps.engine.maxDocumentBytes`. The default is 131072 bytes. Syntax-based
features have a separate 2 MiB limit.

Canonical comparison ignores comments and layout. It may report retained
numeric spellings or value ordering differences. TLPS query export requires
one result and rejects values whose type identity cannot be preserved.
See the [CLI guide](tlps-cli.md) for query syntax and output limitations.

Use **Show CLI Help** to view CLI options. Use **Show Engine and CLI Information** to check availability and versions.
In remote sessions, the CLI must be available on the extension host.

Workspace symbol search scans up to 5,000 TLPS files, excluding common build and dependency directories. Files larger than 2 MiB are skipped.
