import { useCommittedRef } from "@doriface/ui";
import { docSpaces, type Axis } from "@doriface/protocol/layout";
import { useState, type RefObject } from "react";
import { placeWords } from "../sessions/place-words.ts";
import { trackFeatureUsed } from "../telemetry/track.ts";
import type { TerminalEnd, TerminalEndFacts } from "../terminal/terminal-end.ts";
import { findTerminal } from "./layout-model.ts";
import { machineOf } from "./model.ts";
import type { PanelActions } from "./pane-kinds.tsx";
import type { PaneActions } from "./pane-slot.tsx";
import type { Layout, PaneTarget } from "./use-layout.ts";

/** What the pane actions act through: the layout, and the workspace's own terminal starts, closes and ends. */
export interface PaneActionTargets {
  readonly layout: Layout;
  readonly onSplit: (axis: Axis, target: PaneTarget) => void;
  readonly onClose: (address: string) => void;
  readonly onEnd: (address: string, end: TerminalEnd, started: boolean, facts?: TerminalEndFacts) => void;
  readonly onEnded: (address: string, pid: number | null) => void;
}

/** What a kind's body asks of the layout, each call reading the latest layout through `latest`. */
function panelActions(latest: RefObject<{ readonly layout: Layout }>): PanelActions {
  return {
    closePanel: (tab, pane) => void latest.current.layout.closePanel(tab, pane),
    setPanelProps: (tab, pane, panel) => void latest.current.layout.setPanelProps(tab, pane, panel),
    show: (address) => void latest.current.layout.openTerminal(address),
    showBeside: (address, tab, pane) => {
      const { layout } = latest.current;
      const beside = layout.tabs.find((each) => each.key === tab);
      // Beside the pane only when no tab shows the terminal yet and the pane's document is the terminal's machine's.
      const own =
        beside !== undefined && layout.layoutOf(beside.machine) === layout.layoutOf(machineOf(address) ?? null);
      if (!own || findTerminal(layout.tabs, address) !== null) return void layout.openTerminal(address);
      layout.split("row", address, { tab, pane });
    },
    spaceOf: (address) => {
      const { layout } = latest.current;
      const tab = layout.tabs.find((each) => each.panes.some((pane) => pane.address === address));
      const doc = tab === undefined ? null : (layout.layoutOf(tab.machine)?.doc ?? null);
      return doc === null || tab === undefined
        ? undefined
        : docSpaces(doc).find((space) => space.id === tab.space)?.name;
    },
    placeOf: (address) => {
      const machine = address.includes("/") ? address.slice(0, address.indexOf("/")) : null;
      const doc = latest.current.layout.layoutOf(machine)?.doc ?? null;
      return doc === null ? undefined : placeWords(doc, address.slice(address.indexOf("/") + 1));
    },
    editLayout: (machine, edit) => {
      const layout = latest.current.layout.layoutOf(machine ?? null);
      if (layout === undefined || layout.readOnly !== null) return Promise.resolve(false);
      return layout.edit((doc) => (doc === null ? null : edit(doc)));
    },
    openPanel: (mod, name, panel, options) => latest.current.layout.openPanel(mod, name, panel, options),
    answerGrant: (tab, pane, key, endpoint) => {
      trackFeatureUsed("agent_grant", "agent");
      void latest.current.layout.answerGrant(tab, pane, key, endpoint);
    },
    editHold: (tab, pane, edit) => latest.current.layout.editHold(tab, pane, edit),
    takeBack: (tab, pane) => void latest.current.layout.takeBack(tab, pane),
  };
}

/** One set of panel callbacks for the life of the screen, each calling the latest layout: what a phone pane screen uses. */
export function usePanelActions(layout: Layout): PanelActions {
  const latest = useCommittedRef({ layout });
  const [actions] = useState(() => panelActions(latest));
  return actions;
}

/** One set of pane callbacks for the life of the panes, each calling the latest props: a new one would render every pane. */
export function usePaneActions(props: PaneActionTargets): PaneActions {
  const latest = useCommittedRef(props);
  const [actions] = useState<PaneActions>(() => ({
    ...panelActions(latest),
    focus: (tab, pane) => latest.current.layout.focusPane(tab, pane),
    split: (axis, tab, pane) => latest.current.onSplit(axis, { tab, pane }),
    zoom: (tab, pane) => {
      latest.current.layout.focusPane(tab, pane);
      latest.current.layout.toggleZoom();
    },
    close: (address) => latest.current.onClose(address),
    end: (address, end, started, facts) => latest.current.onEnd(address, end, started, facts),
    ended: (address, pid) => latest.current.onEnded(address, pid),
  }));
  return actions;
}
