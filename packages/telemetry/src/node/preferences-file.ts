import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  type CrashIdConsent,
  DEFAULT_TELEMETRY_PREFERENCES,
  isCrashIdConsent,
  isRecord,
  type PreferencesStore,
  type TelemetryConsentState,
  type TelemetryPreferences,
} from "../types.ts";
import { TELEMETRY_SUBDIR } from "./install-id-file.ts";

export const PREFERENCES_FILENAME = "preferences.json";

interface PersistedPreferencesDocument {
  readonly consent: TelemetryConsentState;
  readonly analyticsEnabled: boolean;
  readonly crashReportingEnabled: boolean;
  readonly crashId?: CrashIdConsent | undefined;
  readonly updatedAt?: string | undefined;
  readonly headlessNoticeShown?: boolean | undefined;
  readonly crashIdNoticeShown?: boolean | undefined;
}

const isConsent = (value: unknown): value is TelemetryConsentState =>
  value === "unset" || value === "accepted" || value === "declined";

function parseDocument(raw: unknown): PersistedPreferencesDocument {
  if (!isRecord(raw)) return { ...DEFAULT_TELEMETRY_PREFERENCES };
  const consent = isConsent(raw["consent"]) ? raw["consent"] : "unset";
  const analyticsEnabled = typeof raw["analyticsEnabled"] === "boolean" ? raw["analyticsEnabled"] : false;
  const crashReportingEnabled =
    typeof raw["crashReportingEnabled"] === "boolean" ? raw["crashReportingEnabled"] : false;
  const crashId = isCrashIdConsent(raw["crashId"]) ? raw["crashId"] : undefined;
  const updatedAt = typeof raw["updatedAt"] === "string" ? raw["updatedAt"] : undefined;
  const headlessNoticeShown = raw["headlessNoticeShown"] === true;
  const crashIdNoticeShown = raw["crashIdNoticeShown"] === true;
  return {
    consent,
    analyticsEnabled,
    crashReportingEnabled,
    ...(crashId === undefined ? {} : { crashId }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    ...(headlessNoticeShown ? { headlessNoticeShown: true } : {}),
    ...(crashIdNoticeShown ? { crashIdNoticeShown: true } : {}),
  };
}

function writeAtomicJson(path: string, doc: PersistedPreferencesDocument): void {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== "win32") chmodSync(dir, 0o700);
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, { flag: "wx", mode: 0o600 });
  if (process.platform !== "win32") chmodSync(tmp, 0o600);
  try {
    renameSync(tmp, path);
  } catch (error) {
    rmSync(tmp, { force: true });
    throw error;
  }
}

export class FilePreferencesStore implements PreferencesStore {
  readonly filePath: string;

  constructor(stateDir: string) {
    this.filePath = join(stateDir, TELEMETRY_SUBDIR, PREFERENCES_FILENAME);
  }

  read(): TelemetryPreferences {
    const doc = this.#readDocument();
    return {
      consent: doc.consent,
      analyticsEnabled: doc.analyticsEnabled,
      crashReportingEnabled: doc.crashReportingEnabled,
      ...(doc.crashId === undefined ? {} : { crashId: doc.crashId }),
      ...(doc.updatedAt === undefined ? {} : { updatedAt: doc.updatedAt }),
    };
  }

  write(preferences: TelemetryPreferences): void {
    const existing = this.#readDocument();
    writeAtomicJson(this.filePath, {
      ...preferences,
      ...(existing.headlessNoticeShown === true ? { headlessNoticeShown: true } : {}),
      ...(existing.crashIdNoticeShown === true ? { crashIdNoticeShown: true } : {}),
    });
  }

  headlessNoticeShown(): boolean {
    return this.#readDocument().headlessNoticeShown === true;
  }

  markHeadlessNoticeShown(): void {
    const existing = this.#readDocument();
    if (existing.headlessNoticeShown === true) return;
    writeAtomicJson(this.filePath, { ...existing, headlessNoticeShown: true });
  }

  crashIdNoticeShown(): boolean {
    return this.#readDocument().crashIdNoticeShown === true;
  }

  markCrashIdNoticeShown(): void {
    const existing = this.#readDocument();
    if (existing.crashIdNoticeShown === true) return;
    writeAtomicJson(this.filePath, { ...existing, crashIdNoticeShown: true });
  }

  #readDocument(): PersistedPreferencesDocument {
    try {
      const parsed: unknown = JSON.parse(readFileSync(this.filePath, "utf8"));
      return parseDocument(parsed);
    } catch (error) {
      if (error instanceof Error) return { ...DEFAULT_TELEMETRY_PREFERENCES };
      return { ...DEFAULT_TELEMETRY_PREFERENCES };
    }
  }
}
