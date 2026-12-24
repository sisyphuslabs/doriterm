import { coreError } from "../../src/errors.ts";
import { text, type Raw } from "../../src/json.ts";
import { asStored } from "./hc-shapes.ts";

type Doc = { value: unknown; version: number };

/** hc's doc.get and doc.set as a core keeps them: one document per machine and name, a version
 *  that moves on every write, and `conflict` for a write that names an old version. */
export const docHandlers = (): Readonly<Record<string, (params: Raw) => unknown>> => {
  const docs = new Map<string, Doc>();
  const keyOf = (params: Raw): string =>
    `${text(params, "on") ?? ""}\u0000${text(params, "name") ?? ""}`;
  const docOf = (params: Raw): Doc => docs.get(keyOf(params)) ?? { value: null, version: 0 };
  return {
    "doc.get": (params) => {
      const { value, version } = docOf(params);
      return { value, version };
    },
    "doc.set": (params) => {
      const current = docOf(params);
      if (params["version"] !== current.version) {
        throw coreError("conflict", "document version moved");
      }
      const version = current.version + 1;
      docs.set(keyOf(params), { value: asStored(params["value"] ?? null), version });
      return { version };
    },
  };
};
