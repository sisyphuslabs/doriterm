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
