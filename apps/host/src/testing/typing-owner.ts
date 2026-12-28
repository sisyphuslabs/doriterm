import { PendingJoins } from "../mesh/pending-joins.ts";

const { ask } = PendingJoins.prototype;
let owners = 0;

function answered(this: PendingJoins, ...asked: Parameters<typeof ask>): ReturnType<typeof ask> {
  const [join] = asked;
  const decision = ask.apply(this, asked);
  if (join.kind === "device") this.decide(join.nonce, true, join.code);
  return decision;
}

/**
 * An owner who types the digits of every device that asks a host of this process, at once: for a suite that pairs several
 * devices on one host and is about something else. Returns the way to stop.
 */
export function typingOwner(): () => void {
  owners += 1;
  PendingJoins.prototype.ask = answered;
  let here = true;
  return () => {
    if (here) owners -= 1;
    here = false;
    if (owners === 0) PendingJoins.prototype.ask = ask;
  };
}
