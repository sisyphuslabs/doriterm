import { jest } from "bun:test";
import type { HcConnection } from "@doriface/client";
import { SessionInput, sessionInput } from "../connection/session-input.ts";

/** A connection with its session's input record, as the store opens one; `ask` answers its questions, by default never. */
export function sessionLink(
  ask: (machine: string | undefined) => Promise<unknown> = () => Promise.withResolvers<unknown>().promise,
): HcConnection {
  const link = {} as HcConnection;
  sessionInput.set(
    link,
    new SessionInput(
      () => 0,
      (_, machine) => ask(machine),
      () => false,
    ),
  );
  return link;
}

/** A core that answers at once. */
export const answering = (): Promise<unknown> => Promise.resolve();

/** Under fake timers: the answers are heard, and what waited for them goes 100 ms later, up to three times in a row. */
export async function answersHeard(): Promise<void> {
  for (let round = 0; round < 3; round += 1) {
    // oxlint-disable-next-line no-await-in-loop -- one after the other
    for (let step = 0; step < 6; step += 1) await Promise.resolve();
    jest.advanceTimersByTime(100);
  }
}
