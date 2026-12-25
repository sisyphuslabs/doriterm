import { type HcMethod, isJsonObject, MESH_APPROVAL_DOC, MESH_OFFER_DOC, MESH_STATUS_DOC } from "@doriface/protocol";

/**
 * The documents through which a device answers a join, opens a mesh offer that admits without asking, or writes the
 * mesh status (#2993). The host cannot tell who wrote a document, so an MCP session, which may be an agent itself, never
 * writes them: only the owner's own devices do.
 */
const OWNER_DOCUMENTS: ReadonlySet<unknown> = new Set([MESH_APPROVAL_DOC, MESH_OFFER_DOC, MESH_STATUS_DOC]);

export const OWNERS_DOCUMENT =
  "the owner's approval, invite and mesh status documents are written only by the owner's own devices, not over MCP";

/** Whether an hc call writes one of the owner's documents, which an MCP session is refused. */
export const ownersDocument = (method: HcMethod, args: unknown): boolean =>
  method === "doc.set" && isJsonObject(args) && OWNER_DOCUMENTS.has(args["name"]);
