import type { HcConnection } from "@doriface/client";
import type { PanelAddress } from "@doriface/protocol/panels";
import type { InspectorState, InspectorTab } from "@doriface/protocol/panels";
import type { ReactNode } from "react";
import type { Panels } from "../workspace/use-panels.ts";

/** What a tab of a space's inspector column is drawn with (#3130). */
export interface InspectorContext {
  readonly address: PanelAddress;
  readonly machine: string;
  readonly space: string;
  /** The core connection a tab reads its machine through (`machine.exec` with `on`). */
  readonly connection: HcConnection;
  /** The focused pane's folder; null while it is unknown, which a tab shows as unknown, never as empty. */
  readonly folder: string | null;
  readonly state: InspectorState;
  /** Writes the space's inspector state to the machine's `doriterm.ui` document, keeping every other field. */
  readonly setState: (next: Partial<InspectorState>) => Promise<unknown>;
  readonly openPanel: Panels["openPanel"];
}

export interface InspectorTabSpec {
  readonly id: InspectorTab;
  readonly label: string;
  readonly render: (ctx: InspectorContext) => ReactNode;
  /** The phone destination's screen (mockups 09, 10), with its Back up the phone's route. */
  readonly phone?: (ctx: InspectorContext, onBack: () => void) => ReactNode;
}

const registered = new Map<InspectorTab, InspectorTabSpec>();

/** A slice adds its tab once, from its own module; the column and its toggle exist only while a tab is registered. */
export function registerInspectorTab(spec: InspectorTabSpec): void {
  registered.set(spec.id, spec);
}

/** The registered tabs in the design's order (Files, Changes, Worktrees). */
export function inspectorTabs(order: readonly InspectorTab[]): readonly InspectorTabSpec[] {
  return order.flatMap((id) => {
    const spec = registered.get(id);
    return spec === undefined ? [] : [spec];
  });
}
