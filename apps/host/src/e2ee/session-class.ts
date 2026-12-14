import type { SecureLink } from "@doriface/crypto";
import type { SessionClass } from "@doriface/relay-client";
import type { Peer } from "./authorize.ts";

/** A machine member is a mesh line; a client member or a paired device is a person's device; anything else is unknown. */
export const sessionClassOf = (peer: Peer): SessionClass | undefined => {
  switch (peer.kind) {
    case "member":
      return "peer";
    case "client":
    case "device":
      return "device";
    case "refused":
      return undefined;
  }
};

const classes = new WeakMap<SecureLink, SessionClass>();

/** Kept for the session's resume: a client coming back on a new relay session is admitted as what it was. */
export const rememberClass = (secure: SecureLink, sessionClass: SessionClass | undefined): void => {
  if (sessionClass !== undefined) classes.set(secure, sessionClass);
};

export const classOfSession = (secure: SecureLink): SessionClass | undefined => classes.get(secure);
