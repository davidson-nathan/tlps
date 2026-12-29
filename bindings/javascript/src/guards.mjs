import { ABSENT, ClosedHandleError, DiagnosticError, TlpsNumber } from "./index.mjs";

export const isAbsent = (value) => value === ABSENT;
export const isValue = (value) =>
  value !== null && typeof value === "object" && "info" in value && "toJS" in value;
export const isTlpsNumber = (value) => value instanceof TlpsNumber;
export const isDiagnosticError = (value) => value instanceof DiagnosticError;
export const isClosedHandleError = (value) => value instanceof ClosedHandleError;
export function optional(value) {
  return isAbsent(value) ? undefined : value;
}
