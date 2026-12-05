import { Badge } from "@doriface/ui";
import { useConnection } from "../connection/store.ts";
import { sessionPathLabel, sessionPathWord } from "../settings/session-path.ts";

/**
 * How the open session is carried (Local, Direct or Relay), read from the same connection state Settings > Devices
 * describes in full; that sentence is the chip's tooltip and accessible name. Nothing while no session is open: the
 * header's line then says what the link is doing.
 */
export function RouteChip() {
  const state = useConnection();
  if (state.phase !== "open") return null;
  const label = sessionPathLabel(state.path, state.directReason);
  return (
    <span
      role="img"
      title={label}
      aria-label={`Connection: ${label}`}
      data-route-chip={state.path}
      className="contents"
    >
      <Badge className="rounded-full px-1.5">{sessionPathWord(state.path)}</Badge>
    </span>
  );
}
