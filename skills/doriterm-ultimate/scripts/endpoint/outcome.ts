import { WIRE_ERRORS, type Outcome, type WireError } from "../src/bunshin/wire.ts";
import { parseJson, rawOf, text } from "../src/json.ts";
import type { OpRow } from "./store.ts";

export const INDETERMINATE: WireError = {
  code: "indeterminate",
  message:
    "the operation was cut mid-run and its effect is unknown; it will not run again under this op id",
};

export const wireErrorJson = (error: WireError): string => JSON.stringify(error);

const parseWireError = (json: string | undefined): WireError => {
  const raw = rawOf(parseJson(json ?? ""));
  const code = WIRE_ERRORS.find((known) => known === text(raw, "code"));
  if (code === undefined) throw new Error(`stored error has an unknown code: ${String(json)}`);
  const name = text(raw, "name");
  return {
    code,
    message: text(raw, "message") ?? "",
    ...(name === undefined ? {} : { name }),
    ...(raw["data"] === undefined ? {} : { data: raw["data"] }),
  };
};

export const outcomeOf = (row: OpRow): Outcome => {
  if (row.state === "running") return { state: "in-flight" };
  if (row.state === "done") {
    return { state: "terminal", settled: { ok: true, result: parseJson(row.body ?? "null") } };
  }
  if (row.state === "failed") {
    return { state: "terminal", settled: { ok: false, error: parseWireError(row.error) } };
  }
  return { state: "terminal", settled: { ok: false, error: INDETERMINATE } };
};
