import { useSteady, useStableCallback } from "@doriface/ui";
import { inspectorOf, readUiDoc, withInspector } from "@doriface/protocol/panels";
import { spaceIdOfKey } from "../layout/view.ts";
import { useCallback, useEffect, useMemo } from "react";
import { nextAfterClosing, phoneSpaces } from "./phone-space-rows.ts";
import { spacesInOrder } from "./sidebar-model.ts";
import { findTerminal, tabInstance } from "../layout/find-tab.ts";
import { liveTabs, spaceOfAddress, type Session } from "./model.ts";
import type { ListedSpace } from "../layout/listed-space.ts";
import { useSpaceMove } from "./space-order.ts";
import type { WorkspaceState, WorkspaceRoute } from "./use-workspace-state.ts";
import type { TabClosing } from "./use-tab-closing.ts";

/** A machine's key in the set of read layouts (null: this machine); never empty, and prefixed so no hc name can equal it. */
const readKey = (machine: string | null): string => (machine === null ? "local" : `machine:${machine}`);

export function useWorkspaceSpaces(
  { connection, entries, fed, layout, layouts, failed, narrow }: WorkspaceState,
  { phone }: WorkspaceRoute,
  spaces: readonly ListedSpace[],
  sessions: readonly Session[],
) {
  const selectSpace = useStableCallback(layout.selectSpace);
  // The space keys count the spaces as the sidebar lists them, so "space 2" is the second row a person sees.
  const spaceKeys = useMemo(() => spacesInOrder(entries, spaces).map((space) => space.id), [entries, spaces]);
  const selectedSpace = layout.selectedSpace ?? layout.active?.spaceKey ?? null;
  const moveSpace = useSpaceMove(layouts, failed);
  // A phone's space row opens that space's screen (#1387); the desktop's selection is not the phone's, so none is marked.
  // Its rows count the tabs that screen lists, so a count there is the number of rows it heads (#2122); kept while
  // those counts hold, so the context does not change on every terminal event (#2086).
  const { showSpace } = phone;
  const counted = useSteady(
    useMemo(() => (narrow ? phoneSpaces(spaces, sessions) : spaces), [narrow, spaces, sessions]),
  );
  const spaceSelection = useMemo(
    () =>
      narrow
        ? { spaces: counted, selected: null, select: showSpace, move: moveSpace }
        : { spaces: counted, selected: selectedSpace, select: selectSpace, move: moveSpace },
    [narrow, counted, selectedSpace, selectSpace, showSpace, moveSpace],
  );
  // A space is known once the terminals and every layout document are read; until then its screen says it is loading.
  const spacesRead = fed.loaded && layout.restored;
  // Which machines' layouts the page has read, so the Devices hub tells a machine with no spaces from one not read (#3226).
  // Kept as one string, so the context changes only when what is read does; every key is non-empty, so this machine
  // read alone is never the empty string that means none is read.
  const readLayouts = layouts.flatMap((each) => (each.loaded ? [readKey(each.machine)] : [])).join("\n");
  const coreId = connection.hello.core.id;
  const countsRead = useMemo(() => {
    const read = new Set(readLayouts === "" ? [] : readLayouts.split("\n"));
    return {
      core: coreId,
      layout: (machine: string | null) => read.has(readKey(machine)),
      terminals: fed.loaded,
      unreadable: (machine: string | null) => layouts.find((each) => each.machine === machine)?.unreadable,
    };
  }, [coreId, readLayouts, fed.loaded, layouts]);
  // The space with no tab the person picked: the workspace over the panes starts a shell in it (#5378).
  const emptySpace =
    layout.selectedSpace === null || layout.active !== null
      ? undefined
      : spaces.find((each) => each.id === layout.selectedSpace);
  return { emptySpace, spaceSelection, countsRead, selectSpace, spaceKeys, spacesRead };
}

export function usePhoneSpace(
  { layout }: WorkspaceState,
  { phone }: WorkspaceRoute,
  spaces: readonly ListedSpace[],
  spacesRead: boolean,
) {
  const listedSpace = phone.space === null ? undefined : spaces.find((each) => each.id === phone.space);
  // Back says where it goes: the space it was opened from, by name once the spaces are read (the chevron alone until
  // then), else the Spaces list when it was opened from there.
  const backTo = phone.space === null ? (phone.section === "spaces" ? "Spaces" : null) : (listedSpace?.name ?? "");
  const phoneSpace: ListedSpace | "loading" | null =
    phone.space === null ? null : (listedSpace ?? (spacesRead ? null : "loading"));
  // The space's Files state is its inspector's (the doriterm.ui doc), shared with the desktop and every other device:
  // a file opened here is the one the list's card shows next, there and here (mockup 09).
  const phoneUi = listedSpace === undefined ? undefined : layout.layoutOf(listedSpace.machine ?? null);
  const phoneFiles =
    listedSpace === undefined || phoneUi?.ui === undefined
      ? undefined
      : inspectorOf(phoneUi.ui, spaceIdOfKey(listedSpace.id)).files;
  const phoneRecent =
    listedSpace !== undefined && phoneFiles?.folder === listedSpace.dir ? (phoneFiles.selected?.[0] ?? null) : null;
  const { showFile } = phone;
  const editPhoneUi = phoneUi?.editUi;
  const openOnPhone = useCallback(
    (path: string) => {
      showFile(path);
      if (listedSpace === undefined || editPhoneUi === undefined) return;
      // Filed under the space's own id, as the desktop column files it, so the two share the file last opened.
      const id = spaceIdOfKey(listedSpace.id);
      const { dir } = listedSpace;
      void editPhoneUi((doc) => {
        const read = readUiDoc(doc);
        const files = inspectorOf(read, id).files;
        return withInspector(read, id, {
          files: { ...(files?.folder === dir ? files : {}), folder: dir, selected: [path] },
        });
      });
    },
    [editPhoneUi, listedSpace, showFile],
  );
  const { dropSpace } = phone;
  const spaceGone = phone.space !== null && listedSpace === undefined && spacesRead;
  useEffect(() => {
    if (spaceGone) dropSpace();
  }, [spaceGone, dropSpace]);
  return { backTo, listedSpace, phoneSpace, phoneUi, phoneRecent, openOnPhone };
}

export function phoneTabClose(
  { layout }: WorkspaceState,
  { phone, phoneOpen }: WorkspaceRoute,
  { afterClose, closeTab }: TabClosing,
  spaces: readonly ListedSpace[],
  sessions: readonly Session[],
) {
  return (address: string) => {
    const found = findTerminal(layout.tabs, address);
    if (found === null) return;
    // Closing the tab the phone shows moves the phone on once the close goes ahead: to the tab
    // that takes its place in the space, else up to the screen it came from (#1478).
    const open = found.tab.panes.some((pane) => pane.address === phoneOpen) ? phoneOpen : null;
    afterClose.current = null;
    if (open !== null) {
      // By every pane of the closing tab, not just the one in view: a split tab whose shown pane
      // finished is still listed, under a live sibling's address.
      const closingPanes = found.tab.panes.flatMap((pane) => (pane.address === null ? [] : [pane.address]));
      const space = spaceOfAddress(spaces, open);
      const next = space === undefined ? null : nextAfterClosing(liveTabs(space, sessions), closingPanes);
      afterClose.current = { key: tabInstance(found.tab), leave: () => phone.leave(next) };
    }
    closeTab(tabInstance(found.tab));
  };
}
