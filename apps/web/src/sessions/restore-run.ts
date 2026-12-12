import type { JsonObject, Terminal, TerminalRunParams } from "@doriface/protocol";
import { localOf } from "../workspace/layout-model.ts";
import type { Restorable } from "./restorable.ts";
import { restoreInPlace } from "./restore-place.ts";
import { restorePlan } from "./restore-plan.ts";

export interface RestoreDeps {
  readonly run: (params: TerminalRunParams) => Promise<Terminal>;
  readonly editLayout: (machine: string | undefined, edit: (doc: JsonObject) => JsonObject | null) => Promise<unknown>;
  readonly typeWhenShown: (address: string, text: string) => void;
}

export interface Restored {
  readonly stopped: string;
  readonly address: string;
  readonly placed: boolean;
}

export async function restoreOne(row: Restorable, deps: RestoreDeps): Promise<Restored> {
  const plan = restorePlan(row);
  const started = await deps.run(plan.run);
  let placed = false;
  await deps.editLayout(row.machine, (doc) => {
    const next = restoreInPlace(doc, localOf(row.address), localOf(started.address));
    placed = next !== null;
    return next?.doc ?? null;
  });
  if (plan.typed !== null) deps.typeWhenShown(started.address, plan.typed);
  return { stopped: row.address, address: started.address, placed };
}

export function restoreAll(rows: readonly Restorable[], deps: RestoreDeps): Promise<readonly Restored[]> {
  return rows.reduce<Promise<readonly Restored[]>>(
    async (done, row) => [...(await done), await restoreOne(row, deps)],
    Promise.resolve([]),
  );
}
