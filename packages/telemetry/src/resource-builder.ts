import type { TelemetrySchemaArtifact } from "./schema.ts";
import type {
  TelemetryAttributes,
  TelemetryHostArch,
  TelemetryOsType,
  TelemetrySdkLanguage,
  TelemetrySurface,
} from "./types.ts";

export const TELEMETRY_SDK_NAME = "opentelemetry";
export const TELEMETRY_SDK_VERSION = "0.1.0";

export function randomHex(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export interface OtlpResourceInput {
  readonly schema: TelemetrySchemaArtifact;
  readonly serviceVersion: string;
  readonly instanceId: string;
  readonly installHash: string;
  readonly ci: boolean;
  readonly surface: TelemetrySurface;
  readonly osType: TelemetryOsType;
  readonly osVersion?: string | undefined;
  readonly hostArch: TelemetryHostArch;
  readonly sdkLanguage: TelemetrySdkLanguage;
  readonly sdkVersion?: string | undefined;
}

/** Builds the closed OTLP Resource attributes matching `packages/telemetry-schema` and `omo-telemetry`. */
export function buildOtlpResource(input: OtlpResourceInput): TelemetryAttributes {
  return {
    "service.name": input.schema.product,
    "service.version": input.serviceVersion,
    "service.instance.id": input.instanceId,
    "omo.install.hash": input.installHash,
    "omo.schema.version": input.schema.schema_version,
    "omo.surface": input.surface,
    "omo.ci": input.ci,
    "os.type": input.osType,
    ...(input.osVersion === undefined ? {} : { "os.version": input.osVersion }),
    "host.arch": input.hostArch,
    "telemetry.sdk.name": TELEMETRY_SDK_NAME,
    "telemetry.sdk.language": input.sdkLanguage,
    "telemetry.sdk.version": input.sdkVersion ?? TELEMETRY_SDK_VERSION,
  };
}
