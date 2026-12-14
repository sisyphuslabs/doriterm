import type { TelemetryAttributes, TelemetryPrimitive } from "./types.ts";

export interface OtlpLogRecordInput {
  readonly timeMs: number;
  readonly eventName: string;
  readonly attributes: TelemetryAttributes;
}

export interface OtlpLogsBatchInput {
  readonly resource: TelemetryAttributes;
  readonly scope: { readonly name: string; readonly version: string };
  readonly records: readonly OtlpLogRecordInput[];
}

type OtlpAnyValue =
  | { readonly stringValue: string }
  | { readonly boolValue: boolean }
  | { readonly intValue: string }
  | { readonly doubleValue: number };

interface OtlpKeyValue {
  readonly key: string;
  readonly value: OtlpAnyValue;
}

function encodeAnyValue(value: TelemetryPrimitive): OtlpAnyValue {
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { boolValue: value };
  if (Number.isSafeInteger(value)) return { intValue: String(value) };
  return { doubleValue: value };
}

function encodeAttributes(attributes: TelemetryAttributes): readonly OtlpKeyValue[] {
  return Object.entries(attributes).map(([key, value]) => ({
    key,
    value: encodeAnyValue(value),
  }));
}

function unixNanoString(timeMs: number): string {
  const safeMs = Number.isFinite(timeMs) && timeMs >= 0 ? Math.trunc(timeMs) : 0;
  return String(BigInt(safeMs) * 1_000_000n);
}

/**
 * Encodes an OTLP/HTTP JSON `ExportLogsServiceRequest` matching the collector's JSON decoder.
 * Log record bodies are omitted by design: product telemetry carries only closed attributes.
 */
export function encodeOtlpLogsJson(input: OtlpLogsBatchInput): Uint8Array {
  const payload = {
    resourceLogs: [
      {
        resource: {
          attributes: encodeAttributes(input.resource),
        },
        scopeLogs: [
          {
            scope: {
              name: input.scope.name,
              version: input.scope.version,
            },
            logRecords: input.records.map((record) => {
              const nano = unixNanoString(record.timeMs);
              return {
                timeUnixNano: nano,
                observedTimeUnixNano: nano,
                eventName: record.eventName,
                attributes: encodeAttributes(record.attributes),
              };
            }),
          },
        ],
      },
    ],
  };
  return new TextEncoder().encode(JSON.stringify(payload));
}
