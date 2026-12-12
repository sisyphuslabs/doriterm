import type { JsonObject } from "@doriface/protocol";

/**
 * The machine a panel reads its file on (#3393): the one its props name, else the machine whose layout holds it
 * (`machine`, null for this core's own). Never this client's core for another machine's window. For reads only: a name
 * is relative to the core that resolves it, so a block written back keeps its own `on`. An explicit empty `on`
 * selects this core, including when Files opens a local file beside a pane in another machine's window (#3421).
 */
export const panelOn = (props: JsonObject | null, machine: string | null): string | null => {
  const on = props?.["on"];
  return typeof on === "string" ? (on === "" ? null : on) : machine;
};
