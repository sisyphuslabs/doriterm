import { TabBar, type TabBarProps, type TabDragOut } from "@doriface/ui";
import { useMemo, useRef } from "react";
import { spaceAt, type SpaceDragState, useSpaceDrag } from "./space-drop.tsx";
import { useSpaceSelection } from "./space-selection.ts";
import { tabDragItem, useStripDropSlot, useTabStripDropTarget, useTerminalDragSession } from "./terminal-drag.tsx";
import type { Layout } from "./use-layout.ts";

export interface WorkspaceTabBarProps extends Omit<TabBarProps, "barRef" | "onDragOut" | "dropSlot"> {
  readonly layout: Layout;
}

/**
 * The desktop tab strip wired to the shared terminal drag context: dragging a tab past the strip's lower edge drives
 * TerminalDragProvider so the active tab's panes preview and take the drop, and dragging a pane header onto the strip
 * shows a hollow tab where it lands and detaches that pane into a new tab there.
 */
export function WorkspaceTabBar({ layout, tabs, ...props }: WorkspaceTabBarProps) {
  const bar = useRef<HTMLDivElement>(null);
  const session = useTerminalDragSession();
  const dropSlot = useStripDropSlot();
  useTabStripDropTarget(bar);
  const spaceDrag = useSpaceDrag().set;
  const { spaces } = useSpaceSelection();

  const latest = useRef({ layout, tabs, session, spaces, spaceDrag });
  latest.current = { layout, tabs, session, spaces, spaceDrag };

  const dragOut = useMemo<TabDragOut | undefined>(() => {
    if (session === null) return undefined;
    const itemOf = (id: string): { readonly address: string; readonly name: string } | null => {
      const tab = latest.current.layout.tabs.find((each) => each.key === id);
      if (tab === undefined) return null;
      const address = latest.current.layout.focusedTerminalOf?.(id) ?? tabDragItem(id);
      const name = latest.current.tabs.find((each) => each.id === id)?.title ?? tab.name;
      return { address, name };
    };
    // Over the sidebar the tab moves to the space under it: every space it cannot move to dims while it is dragged.
    const overSpaces = (id: string, x: number, y: number): SpaceDragState => {
      const { layout: now, spaces: listed } = latest.current;
      const refused = new Set(
        listed.filter((space) => now.spaceDrop(id, space.id)?.kind === "refused").map((space) => space.id),
      );
      const hit = spaceAt(x, y);
      const drop = hit === null ? null : now.spaceDrop(id, hit.key);
      return { refused, over: hit === null || drop === null ? null : { space: hit.key, drop } };
    };
    return {
      move: (id, x, y) => {
        const state = overSpaces(id, x, y);
        latest.current.spaceDrag(state);
        if (spaceAt(x, y) !== null) {
          latest.current.session?.cancel();
          return true;
        }
        const item = itemOf(id);
        if (item === null) return false;
        latest.current.session?.move(item.address, item.name, x, y);
        return true;
      },
      drop: (id, x, y) => {
        latest.current.spaceDrag(null);
        const hit = spaceAt(x, y);
        if (hit !== null) {
          latest.current.session?.cancel();
          void latest.current.layout.moveToSpace(id, hit.key, hit.name);
          return;
        }
        const item = itemOf(id);
        if (item === null) latest.current.session?.cancel();
        else
          latest.current.session?.drop(item.address, x, y, (target) => {
            void latest.current.layout.dropTab(id, item.address, target);
          });
      },
      cancel: () => {
        latest.current.spaceDrag(null);
        latest.current.session?.cancel();
      },
    };
  }, [session]);

  return (
    <TabBar
      {...props}
      tabs={tabs}
      barRef={bar}
      {...(dragOut === undefined ? {} : { onDragOut: dragOut })}
      dropSlot={dropSlot}
    />
  );
}
