import { controlIsLive, controlSocketPath } from "../control.ts";

export const WAIT_POLL_MS = 200;

/** How often a service that waits for its state dir looks whether the other host has gone. */
export const TAKE_OVER_POLL_MS = 2_000;

/**
 * Waits while another host runs on the state dir: the desktop app runs its own while it is open, and one state dir holds
 * one host. A service that exited instead would be started again and again by its manager (#5263).
 */
export async function waitForTurn(
  stateDir: string,
  log: (line: string) => void,
  everyMs = TAKE_OVER_POLL_MS,
): Promise<void> {
  if (!(await controlIsLive(stateDir))) return;
  log(
    `another doriface-host runs on ${stateDir}, as the Doriterm app does while it is open; this one waits for it to quit`,
  );
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- waits for another process to quit; the next look follows its rest
    await Bun.sleep(everyMs);
    // oxlint-disable-next-line no-await-in-loop -- one look at the control socket at a time
    if (!(await controlIsLive(stateDir))) break;
  }
  log("the other doriface-host has quit; this one starts");
}

export const pause = (deadline: number): Promise<void> =>
  Bun.sleep(Math.min(WAIT_POLL_MS, Math.max(0, deadline - Date.now())));

export function waitSeconds(value: string): number {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`--wait-host wants a positive number of seconds, got ${JSON.stringify(value)}`);
  }
  return seconds;
}

/** Polls the state dir's control socket until a running host answers, so what follows is that host's answer, never a file. */
export async function waitForHost(stateDir: string, deadline: number, out: (text: string) => void): Promise<void> {
  if (await controlIsLive(stateDir)) return;
  const seconds = Math.ceil((deadline - Date.now()) / 1000);
  out(`Waiting for doriface-host to start (up to ${seconds} s)...\n`);
  const poll = async (): Promise<boolean> => {
    if (Date.now() >= deadline) return false;
    await pause(deadline);
    return (await controlIsLive(stateDir)) || poll();
  };
  if (await poll()) return;
  throw new Error(
    `no running doriface-host answered on ${controlSocketPath(stateDir)} in time; check that the service started`,
  );
}
