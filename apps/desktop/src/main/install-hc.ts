import { HcInstallError, type HcInstalled } from "@doriface/host/hc-install";
import { Channel, type HcInstallAnswer } from "../shared/bridge.ts";

interface Page {
  isDestroyed(): boolean;
  send(channel: string, ...args: unknown[]): void;
}

/**
 * Installs herdr-core for the page that asks: sends it each phase, then null, and answers the installed hc or why there
 * is none. One install runs at a time: a page that asks while one runs, as after a reload, joins it. It is sent the
 * phase that install is in, then the rest, and gets the same answer (#4768). A page whose window closed meanwhile is
 * passed over: sending to it throws, which would fail the install for the page that joined.
 */
export function hcInstaller(
  install: (onPhase: (phase: string) => void) => Promise<HcInstalled>,
): (page: Page) => Promise<HcInstallAnswer> {
  const pages = new Set<Page>();
  const tell = (phase: string | null): void => {
    for (const page of pages) if (!page.isDestroyed()) page.send(Channel.hcInstallPhase, phase);
  };
  let phase: string | undefined;
  let running: Promise<HcInstallAnswer> | undefined;
  const run = async (): Promise<HcInstallAnswer> => {
    try {
      const installed = await install((next) => {
        phase = next;
        tell(next);
      });
      return { installed: { version: installed.version, path: installed.path } };
    } catch (error) {
      if (error instanceof HcInstallError) return { failed: { phase: error.phase, message: error.message } };
      throw error;
    } finally {
      tell(null);
      pages.clear();
      phase = undefined;
      running = undefined;
    }
  };
  return (page) => {
    pages.add(page);
    if (phase !== undefined) page.send(Channel.hcInstallPhase, phase);
    running ??= run();
    return running;
  };
}
