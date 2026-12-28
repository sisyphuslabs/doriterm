import { ASKS_DOC } from "@doriface/protocol/panels";
import {
  type HcMethod,
  isJsonObject,
  MESH_APPROVAL_DOC,
  MESH_OFFER_DOC,
  MESH_STATUS_DOC,
  PAIRED_DEVICES_DOC,
  SOLO_JOINS_DOC,
} from "@doriface/protocol";

/**
 * The documents the host and the owner's own devices talk through: an answer to a join, an offer that admits without
 * asking (#2993), who joined and who waits. The host cannot tell who wrote a document, and an MCP session may be an agent
 * itself, so over MCP they are neither written nor read, whatever the session's scopes: `mesh status` answers the members
 * and the waiting joins. Nor are the agents' questions to the person (#5510): an assistant could answer in their place.
 */
const OWNER_DOCUMENTS: ReadonlySet<unknown> = new Set([
  ASKS_DOC,
  MESH_APPROVAL_DOC,
  MESH_OFFER_DOC,
  MESH_STATUS_DOC,
  PAIRED_DEVICES_DOC,
  SOLO_JOINS_DOC,
]);

export const OWNERS_DOCUMENT =
  "the owner's approval, invite, join and device documents are not read or written over MCP; mesh status lists the members and the waiting joins";

/** Whether an hc call names one of the owner's documents, which an MCP session is refused. */
export const ownersDocument = (method: HcMethod, args: unknown): boolean =>
  (method === "doc.set" || method === "doc.get") && isJsonObject(args) && OWNER_DOCUMENTS.has(args["name"]);
