import { CloseTabDialog } from "./close-tab-dialog.tsx";
import { stillClosing } from "./close-set.ts";
import type { SessionAsk } from "./session-context.ts";
import { SessionDialogs } from "./session-dialogs.tsx";
import { endedWith } from "../layout/borrowed.ts";
import { findTabByKeyOrInstance, findTerminal, tabInstance } from "../layout/find-tab.ts";
import { renameTerminalAndTab, sessionCalls } from "./session-actions.ts";
import type { WorkspaceState } from "./use-workspace-state.ts";
import type { TabClosing } from "./use-tab-closing.ts";
import type { ListedSpace } from "../layout/listed-space.ts";

interface WorkspaceCloseProps {
  readonly workspace: WorkspaceState;
  readonly closingActions: TabClosing;
  readonly ask: SessionAsk | null;
  readonly done: () => void;
  readonly spaces: readonly ListedSpace[];
}

export function WorkspaceCloseDialogs({ workspace, closingActions, ask, done, spaces }: WorkspaceCloseProps) {
  const {
    connection,
    roster: { terminals, views },
    layout,
    drops,
  } = workspace;
  const { closing: closingSessions, kept, dropClosed } = drops;
  const { closingTab, closingSet, setClosingSet, setClosingTab, closed, lastOfSpace, afterClose } = closingActions;
  const closing = closingTab === null ? undefined : findTabByKeyOrInstance(layout.tabs, closingTab);
  // The tabs a close-to-the-right or close-others takes, as one tab of all their panes for the one question it asks.
  const closingTabs = stillClosing(layout.tabs, closingSet);
  const [firstClosing] = closingTabs;
  const closingSetTab =
    firstClosing === undefined ? undefined : { ...firstClosing, panes: closingTabs.flatMap((tab) => tab.panes) };
  return (
    <>
      <SessionDialogs
        connection={connection}
        views={views}
        terminals={terminals}
        ask={ask}
        rename={(address, name) => renameTerminalAndTab(sessionCalls(connection), layout, address, name)}
        onDone={done}
        onDrop={(address) => {
          // A tab's only pane closes as its tab (closeTab), so its drop is that tab's close going ahead.
          const found = findTerminal(layout.tabs, address);
          if (found !== null && found.tab.panes.length === 1) closed(tabInstance(found.tab));
          dropClosed(address);
        }}
        onKept={kept}
      />
      {closing === undefined ? null : (
        <CloseTabDialog
          key={closing.key}
          connection={connection}
          views={views}
          terminals={terminals}
          tab={closing}
          {...(lastOfSpace(closing)
            ? {
                space: {
                  name: spaces.find((space) => space.id === closing.spaceKey)?.name ?? "Space",
                },
              }
            : {})}
          onClosed={() => {
            closed(tabInstance(closing));
            closingSessions(endedWith(closing));
            layout.closeTab(tabInstance(closing));
          }}
          onDone={() => {
            afterClose.current = null;
            setClosingTab(null);
          }}
          onKept={kept}
        />
      )}
      {closingTabs.length === 0 || closingSetTab === undefined ? null : (
        <CloseTabDialog
          key={closingSet.join(" ")}
          connection={connection}
          views={views}
          terminals={terminals}
          tab={closingSetTab}
          tabs={closingTabs.length}
          onClosed={() => {
            closingSessions(endedWith(closingSetTab));
            layout.closeTabSet(closingTabs);
          }}
          onDone={() => setClosingSet([])}
          onKept={kept}
        />
      )}
    </>
  );
}
