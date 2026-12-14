import { app, type BrowserWindow } from "electron";
import { renameSync, writeFileSync } from "node:fs";
import {
  LAUNCH_TRACE_ENV,
  LAUNCH_TRACE_PROMPT_ENV,
  type LaunchStep,
  type LaunchTrace,
  type PromptWatch,
  watchFirstPrompt,
} from "../shared/launch-trace.ts";

const PROMPT_TIMEOUT_MS = 30_000;
const now = (): number => performance.timeOrigin + performance.now();

/** Records the launch steps for the trace file (../shared/launch-trace.ts) when DORITERM_LAUNCH_TRACE names one. */
function traceLaunch(file: string, prompt: string | undefined): void {
  const steps: Partial<Record<LaunchStep, number>> = { mainStart: now() };
  const mark = (step: LaunchStep): void => {
    steps[step] ??= now();
  };
  let paints: Readonly<Record<string, number>> = {};
  let written = false;
  const write = (): void => {
    if (written) return;
    written = true;
    const trace: LaunchTrace = {
      processStart: performance.timeOrigin,
      steps,
      paints,
      versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node },
      platform: process.platform,
      arch: process.arch,
    };
    // Written beside it and renamed, so a reader that sees the file never reads half of it.
    const partial = `${file}.${String(process.pid)}.tmp`;
    writeFileSync(partial, JSON.stringify(trace));
    renameSync(partial, file);
  };
  // After the whole main module (every import and its top level) has run.
  setImmediate(() => mark("mainLoaded"));
  void app.whenReady().then(() => mark("appReady"));
  const watchWindow = (window: BrowserWindow): void => {
    mark("windowCreated");
    window.once("ready-to-show", () => mark("readyToShow"));
    window.once("show", () => mark("shown"));
    const contents = window.webContents;
    contents.once("did-finish-load", () => {
      mark("loaded");
      if (prompt === undefined) write();
    });
    contents.once("dom-ready", () => {
      mark("domReady");
      if (prompt === undefined) return;
      const watch = async (): Promise<void> => {
        try {
          const answer: PromptWatch = await contents.executeJavaScript(
            `(${watchFirstPrompt.toString()})(window, ${JSON.stringify(prompt)}, ${PROMPT_TIMEOUT_MS})`,
          );
          paints = answer.paints;
          if (answer.firstPrompt !== null) steps.firstPrompt = answer.firstPrompt;
        } catch (error) {
          console.error(`launch trace: ${String(error)}`);
        } finally {
          write();
        }
      };
      void watch();
    });
  };
  app.once("browser-window-created", (_event, window) => watchWindow(window));
}

const file = process.env[LAUNCH_TRACE_ENV];
if (file !== undefined && file !== "") traceLaunch(file, process.env[LAUNCH_TRACE_PROMPT_ENV] || undefined);
