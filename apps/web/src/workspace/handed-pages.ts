import { handoverIn, readHandover } from "@doriface/protocol/panels";
import { marking, type Session } from "./attention.ts";
import { qualify } from "./layout-model.ts";
import type { MachineLayout } from "./use-layout-docs.ts";

const handedCopy = marking({ handed: true });

/**
 * The terminals with those whose agent handed the person a page and waits for it (#5510) marked, as the holds in each
 * machine's `doriterm.ui` say; `terminals` itself while no page is out.
 */
export function withHandovers(
  terminals: readonly Session[],
  layouts: readonly Pick<MachineLayout, "machine" | "ui">[],
): readonly Session[] {
  const waiting = new Set(
    layouts.flatMap(({ machine, ui }) =>
      Object.keys(Object(ui?.raw["holds"])).flatMap((address) => {
        const given = ui === undefined ? null : readHandover(handoverIn(ui, address));
        return given === null ? [] : [qualify(given.by, machine)];
      }),
    ),
  );
  return waiting.size === 0
    ? terminals
    : terminals.map((terminal) => (waiting.has(terminal.address) ? handedCopy(terminal) : terminal));
}
