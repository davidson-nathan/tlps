export class TlpsError extends Error {
  constructor(message, status = 0, diagnostics = []) {
    super(message);
    this.name = "TlpsError";
    this.status = status;
    this.diagnostics = diagnostics;
  }
}
export class DiagnosticError extends TlpsError {
  constructor(message, status = 6, diagnostics = []) {
    super(message, status, diagnostics);
    this.name = "DiagnosticError";
    this.diagnostics = Object.freeze(
      diagnostics.map((diagnostic) =>
        Object.freeze({
          ...diagnostic,
          codeName:
            diagnostic.code >= 1000 && diagnostic.code <= 9999
              ? `TLPS${String(diagnostic.code).padStart(4, "0")}`
              : undefined,
          related: Object.freeze(
            (diagnostic.related ?? []).map((span) => Object.freeze({ ...span })),
          ),
        }),
      ),
    );
  }
}
export class ClosedHandleError extends TlpsError {
  constructor(message = "TLPS handle is closed") {
    super(message);
    this.name = "ClosedHandleError";
  }
}
