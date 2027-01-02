import type { RelayDeps } from "../connection/relay-deps.ts";
import { type ConnectionSettings, DEFAULT_SETTINGS } from "../connection/settings.ts";
import { pairAndOpen } from "./handshake.ts";

export type RememberedHost = Pick<ConnectionSettings, "hostId" | "hostKey" | "relayUrl">;

/** Pairs as the app does, hands over what it would save for the host, and closes the session the pairing opened. */
export const pairAndRemember = (
  offer: Parameters<typeof pairAndOpen>[0],
  name: string,
  save: (host: RememberedHost) => void,
  deps: RelayDeps,
): Promise<void> =>
  pairAndOpen(
    offer,
    name,
    {
      settings: DEFAULT_SETTINGS,
      pair: ({ hostId, hostKey, relayUrl }, opened) => {
        opened?.connection.close();
        save({ hostId, hostKey, relayUrl });
      },
    },
    deps,
  );
