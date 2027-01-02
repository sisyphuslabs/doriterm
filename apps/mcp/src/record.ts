import type { Grant } from "./endpoint.ts";

/** The methods and tools a record may name. A request can put anything there, so any other name is written as "other". */
const METHODS: ReadonlySet<string> = new Set([
  "server/discover",
  "tools/list",
  "tools/call",
  "prompts/list",
  "prompts/get",
  "resources/list",
  "resources/read",
  "subscriptions/listen",
  "events/list",
  "events/stream",
]);
const TOOLS: ReadonlySet<string> = new Set(["doriterm"]);
const known = (names: ReadonlySet<string>, name: string | undefined): string =>
  name === undefined ? "" : names.has(name) ? name : "other";

/** The Analytics Engine binding as this Worker uses it; each point carries the time it was written. */
export interface Dataset {
  writeDataPoint(point: { readonly indexes: string[]; readonly blobs: string[]; readonly doubles: number[] }): void;
}

export interface Call {
  readonly grant?: Grant | undefined;
  readonly method?: string | undefined;
  readonly tool?: string | undefined;
  readonly status: number;
  readonly requestBytes: number;
  readonly replyBytes: number;
  readonly milliseconds: number;
}

/**
 * The only thing this Worker keeps of a call: who asked which machine for which method, how much, how long and how it
 * ended. Nothing a request or a reply contains reaches it.
 */
export async function record(dataset: Dataset, call: Call): Promise<void> {
  const host = call.grant === undefined ? "" : await hashed(call.grant.hostId);
  dataset.writeDataPoint({
    indexes: [host],
    blobs: [host, call.grant?.agent ?? "", known(METHODS, call.method), known(TOOLS, call.tool)],
    doubles: [call.status, call.requestBytes, call.replyBytes, call.milliseconds],
  });
}

async function hashed(hostId: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(hostId));
  return new Uint8Array(digest).slice(0, 16).toHex();
}
