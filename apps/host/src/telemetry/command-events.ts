import type { TelemetryEnv } from "@doriface/telemetry";
import { HostEvents } from "./host-events.ts";
import { HostTelemetrySurface } from "./host-telemetry.ts";

/**
 * The events of a one-shot command (`update`, `mcp on|off`), queued under its state dir. No running host flushes what
 * such a command queued, so `send` sends it before the command ends; a failed send is handed to `fail`.
 */
export function commandEvents(stateDir: string, env: TelemetryEnv = process.env) {
  const telemetry = new HostTelemetrySurface({ stateDir, env });
  let queued = false;
  const events = new HostEvents(telemetry, () => {
    queued = true;
  });
  const send = async (fail: (error: unknown) => void): Promise<void> => {
    if (queued) await telemetry.flush().catch(fail);
  };
  return { events, send };
}
