import type { HcConnection } from "@doriface/client";
import { JoinRequestCard } from "../mesh/join-request-card.tsx";
import { useKeyboardRoom } from "../terminal/keyboard-inset.ts";

/** The card of a waiting join over the workspace. The keyboard is read here, so only the card renders as it moves. */
export function WaitingRequest({ connection }: { readonly connection: HcConnection }) {
  return <JoinRequestCard connection={connection} keyboard={useKeyboardRoom()} />;
}
