import { STATUS_ORDER, type WorkspaceTab } from "@doriface/ui";
import { agentStatus } from "./attention.ts";
import { type LayoutTab } from "../layout/layout-model.ts";
import { tabInstanceOf } from "../layout/find-tab.ts";
import { isLead, programKind, type Session, tabName, tabTitle } from "./model.ts";
import { panelId } from "./tab-identifiers.ts";
import { panelIcon } from "./panel-icon.tsx";
import { frontIcon } from "./tab-live.tsx";

/**
 * A tab as the strip draws it: its name, else its agent's title (#1541), else its place in its space (1, 2, ...), with the
 * icon of its agent, else of its first pane's program, the state that most needs the person among its panes, and whether
 * one of them leads the others. No machine label: the bar shows one space's tabs, and a space is one machine's (#404, #478).
 */
export function tabEntry(
  tab: LayoutTab,
  position: number,
  byAddress: ReadonlyMap<string, Session>,
  /** The terminal whose close waits for its tab to be placed (useTabClosing): its tab shows the close as taken. */
  closeWaiting: string | null = null,
): WorkspaceTab {
  const shown = tab.panes.flatMap((pane) => {
    const terminal = pane.address === null ? undefined : byAddress.get(pane.address);
    return terminal === undefined ? [] : [terminal];
  });
  const agent = shown.find((terminal) => programKind(terminal) === "agent");
  const first = shown[0];
  const lead = agent ?? first;
  const icon = lead === undefined ? panelIcon(tab.panes[0]?.mod ?? null) : frontIcon(lead);
  const statuses = new Set(shown.map(agentStatus));
  // The state that most needs the person among its panes, as the sidebar sections rank them.
  const status = STATUS_ORDER.find((each) => statuses.has(each));
  const instance = tabInstanceOf(tab);
  return {
    id: tab.key,
    ...(instance === undefined ? {} : { instance }),
    arrivalKey: tab.mount ?? tab.key,
    title: tabTitle(tabName(tab.name, tab.panes.length === 1 ? first : undefined), position, agent, first),
    controls: panelId(tab.key),
    pinned: tab.pinned,
    ...(icon === undefined ? {} : { icon }),
    ...(status === undefined ? {} : { status }),
    ...(shown.some(isLead) ? { lead: true } : {}),
    ...(closeWaiting !== null && tab.panes.some((pane) => pane.address === closeWaiting) ? { closing: true } : {}),
  };
}
