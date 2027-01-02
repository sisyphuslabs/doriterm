import { isJsonObject, type JsonValue } from "./json.ts";

/**
 * The herdr document a mesh member writes the machines attached to its core to (#2997), and what every other member reads
 * through its mesh line.
 */
export const ATTACHED_DOC = "doriface-attached";

export const ATTACHED_DOC_VERSION = 1;

/**
 * Whether the member `hostId` says in its document that it cuts its line to `name` off when that line falls silent, so
 * nothing typed into it runs later (#5322). False for a document of anyone else, and for a host from before it said so.
 */
export function cutsOffIn(value: JsonValue, hostId: string, name: string): boolean {
  if (!isJsonObject(value) || value["v"] !== ATTACHED_DOC_VERSION || value["self"] !== hostId) return false;
  const machines = value["machines"];
  return (
    Array.isArray(machines) &&
    machines.some((entry) => isJsonObject(entry) && entry["name"] === name && entry["cutsOff"] === true)
  );
}
