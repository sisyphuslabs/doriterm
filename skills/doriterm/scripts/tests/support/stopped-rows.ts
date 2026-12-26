import { coreError } from "../../src/errors.ts";
import { rawOf, type Raw } from "../../src/json.ts";

/** A fake core's answers for terminals a restart stopped: listed, read and labelled as hc does. */
export const stoppedRows = (rows: () => readonly Raw[], machines: readonly Raw[] = []) => {
  const labels = new Map<unknown, Raw>();
  const shown = (): readonly Raw[] =>
    rows().map((row) => ({ ...row, labels: labels.get(row["address"]) ?? row["labels"] }));
  const find = ({ terminal }: Raw): Raw => {
    const row = shown().find((each) => each["address"] === terminal);
    if (row === undefined) throw coreError("not_found", `no terminal ${String(terminal)}`);
    return row;
  };
  return {
    "terminal.list": () => ({ terminals: shown(), hidden_finished: 0, machines }),
    "terminal.get": find,
    // A label set to "" goes; hc answers with every label left.
    "terminal.label": (params: Raw) => {
      const next = { ...rawOf(find(params)["labels"]), ...rawOf(params["labels"]) };
      labels.set(
        params["terminal"],
        Object.fromEntries(Object.entries(next).filter(([, value]) => value !== "")),
      );
      return find(params);
    },
  };
};
