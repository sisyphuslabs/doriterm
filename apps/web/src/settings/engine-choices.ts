import type { Engine } from "../voice/voice-settings.ts";

/** An engine the Speech engine segment can show; "ask" (nothing chosen yet) is shown as the one it asks about. */
export type ShownEngine = Exclude<Engine, "ask">;

export interface EngineChoice {
  readonly value: ShownEngine;
  readonly label: string;
}

const ON_DEVICE: EngineChoice = { value: "device", label: "On device" };
const BROWSER: EngineChoice = { value: "service", label: "Browser" };
const SONIOX: EngineChoice = { value: "soniox", label: "Soniox" };

/**
 * The engines this page can run. The desktop app's Chromium has no browser speech service (Electron 45 answers a
 * recognizer's start with not-allowed whatever the permissions), so the app offers its system recognizer and Soniox only;
 * a browser offers all three (mockup P6).
 */
export function engineChoices(desktop: boolean): readonly EngineChoice[] {
  return desktop ? [ON_DEVICE, SONIOX] : [ON_DEVICE, BROWSER, SONIOX];
}

/** The segment's selection for a stored engine: in the desktop app anything but Soniox runs on the system recognizer. */
export function shownEngine(engine: Engine, desktop: boolean): ShownEngine {
  if (engine === "soniox") return "soniox";
  if (desktop) return "device";
  return engine === "ask" ? "service" : engine;
}
