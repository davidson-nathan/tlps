import type { ABSENT, ClosedHandleError, DiagnosticError, TlpsNumber, Value } from "./index.mjs";

export declare function isAbsent(value: unknown): value is typeof ABSENT;
export declare function isValue(value: unknown): value is Value;
export declare function isTlpsNumber(value: unknown): value is TlpsNumber;
export declare function isDiagnosticError(value: unknown): value is DiagnosticError;
export declare function isClosedHandleError(value: unknown): value is ClosedHandleError;
export declare function optional<T>(value: T | typeof ABSENT): T | undefined;
