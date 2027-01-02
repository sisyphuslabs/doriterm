import type { MeshPendingJoin } from "@doriface/protocol";
import type { Answered } from "./join-requests.ts";
import type { PendingAnswer } from "./groups.ts";
import { wrongDigitsText } from "./six-digits.ts";

/** What a join that takes no answer says: the host's word on the last one, never more than the host said (#2936). */
export function settledText(
  state: Exclude<PendingAnswer, "open" | "expired">,
  join: Pick<MeshPendingJoin, "kind" | "name">,
  holder: string,
): string {
  switch (state) {
    case "sending":
      return `Sending the answer to ${holder}`;
    case "approve":
      return `Waiting for ${join.kind === "agent" || join.kind === "device" ? `the ${join.kind}` : join.name} to confirm the code`;
    case "deny":
      return "Denied: the codes differed. Open a new invite.";
    case "over":
      return wrongDigitsText(0);
    case "gone":
      return `${holder} no longer holds this join: it expired or was answered elsewhere. Open a new invite.`;
  }
}

/** The holder's reason for refusing the last answer to this join, when it refused one. */
export const refusalText = (
  join: MeshPendingJoin,
  holder: string,
  answered: Answered | undefined,
): string | undefined =>
  answered?.nonce === join.nonce && answered.outcome.kind === "refused"
    ? answered.outcome.triesLeft !== undefined
      ? wrongDigitsText(answered.outcome.triesLeft)
      : `${holder} refused that answer: ${answered.outcome.reason}`
    : undefined;
