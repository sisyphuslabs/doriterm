import type { ListedSpace } from "../layout/listed-space.ts";
import { spaceOfAddress } from "./model.ts";
import type { SessionAsk } from "./session-context.ts";
import type { SessionVerb } from "./use-app-actions.ts";

/** Asks about the session in view, or its space; false when there is none to ask about. */
export const sessionVerb =
  (
    inView: string | null,
    spaces: readonly ListedSpace[],
    setAsk: (ask: SessionAsk) => void,
    setSpaceAsk: (space: string | null) => void,
  ): SessionVerb =>
  (verb) => {
    const space = inView === null ? undefined : spaceOfAddress(spaces, inView);
    if (inView === null || (verb === "rename-space" && space === undefined)) return false;
    if (verb === "rename-space") setSpaceAsk(space?.id ?? null);
    else setAsk({ kind: verb, address: inView });
    return true;
  };
