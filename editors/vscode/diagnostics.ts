import type { EngineDiagnostic } from "./engine";
import { byteSpanToIndexRange } from "./positions";

export interface DiagnosticRecord {
  range: { start: number; end: number };
  message: string;
  severity: number;
  code: string;
  related: Array<{ range: { start: number; end: number }; message: string }>;
}

export function isCurrentVersion(resultVersion: number, currentVersion: number): boolean {
  return resultVersion === currentVersion;
}

export function convertDiagnostics(
  text: string,
  diagnostics: readonly EngineDiagnostic[],
): DiagnosticRecord[] {
  const converted: DiagnosticRecord[] = [];
  for (const item of diagnostics) {
    const start = finiteOffset(item.offset);
    const end = finiteOffset(item.endOffset, start);
    const range = byteSpanToIndexRange(text, start, end);
    const code = diagnosticCode(item);
    const related = (item.related ?? []).map((span) => {
      const relatedRange = byteSpanToIndexRange(
        text,
        finiteOffset(span.offset),
        finiteOffset(span.endOffset, span.offset),
      );
      return { range: relatedRange, message: span.label || span.message || item.message };
    });
    const truncated = code === "TLPS9001" || code === "TLPS7005";
    converted.push({
      range,
      message: item.message,
      severity: truncated ? 2 : severity(item.severity),
      code,
      related: truncated ? [] : related,
    });
  }
  return converted;
}

function finiteOffset(value: unknown, fallback: unknown = 0): number {
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return typeof fallback === "bigint" ? Number(fallback) :
    typeof fallback === "number" && Number.isFinite(fallback) ? fallback : 0;
}

function diagnosticCode(item: EngineDiagnostic): string {
  if (typeof item.code === "string" && /^TLPS\d{4}$/.test(item.code)) return item.code;
  const code = typeof item.code === "number" ? item.code : Number(item.code);
  return Number.isInteger(code) && code >= 0 ? `TLPS${String(code).padStart(4, "0")}` : "TLPS0000";
}

function severity(value: unknown): number {
  return value === 1 ? 0 : value === 2 ? 1 : value === 3 ? 2 : 0;
}
