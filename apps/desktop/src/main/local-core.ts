import { assertAppFrame } from "./app-frame.ts";
import type { IpcSender } from "./ipc-handlers.ts";

export interface LocalCoreDeps {
  readonly origin: string;
  /** `hc server status`'s output on this computer; rejects when no hc answers. */
  readonly status: () => Promise<string>;
}

const coreIdOf = (output: string): string | null => {
  try {
    const status: unknown = JSON.parse(output);
    const core: unknown = typeof status === "object" && status !== null ? Reflect.get(status, "core") : undefined;
    const id: unknown = typeof core === "object" && core !== null ? Reflect.get(core, "id") : undefined;
    return typeof id === "string" && id !== "" ? id : null;
  } catch {
    // Not JSON: an hc too old to print its status as JSON names no core.
    return null;
  }
};

/**
 * This computer's hc core id for the app's own page. A core keeps its id until its state is wiped, so the first answer
 * is kept for the launch; a miss is asked again next time, as hc may start later than the app.
 */
export function localCoreHandler(deps: LocalCoreDeps): (event: IpcSender) => Promise<string | null> {
  let known: string | null = null;
  return async (event) => {
    assertAppFrame(event, deps.origin);
    if (known !== null) return known;
    known = await deps.status().then(coreIdOf, () => null);
    return known;
  };
}
