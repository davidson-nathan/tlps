import {
  canonical,
  ClosedHandleError,
  DiagnosticError,
  native,
  parse,
  type CanonicalOptions,
  type Diagnostic,
} from "@nathansan/tlps";

const options: CanonicalOptions = {
  includeSchema: true,
  includeDefault: false,
  maxOutputBytes: 4096n,
};
const document = parse("const value = 1;");
canonical(document, options);
const diagnostics: readonly Diagnostic[] = [];
new DiagnosticError("invalid document", 6, diagnostics);
new ClosedHandleError();
const abiVersion: Readonly<{ major: number; minor: number }> = native.abiGetInfo().abiVersion;
void abiVersion;
document.close();
