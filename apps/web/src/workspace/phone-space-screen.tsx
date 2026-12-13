import type { HcConnection } from "@doriface/client";
import { IconButton } from "@doriface/ui";
import { Search } from "lucide-react";
import type { ReactNode } from "react";
import { PhoneFilesScreen } from "../files/phone-files-screen.tsx";
import { fileName } from "../viewer/viewer-kind.ts";
import type { ListedSpace, Session } from "./model.ts";
import { TabPanel } from "./phone-bottom-bar.tsx";
import type { PhoneSection } from "./phone-route.ts";
import { PhoneSpace, useSpaceLine } from "./phone-space.tsx";
import { needsYouCount } from "./phone-tab-bar.tsx";
import { PushedScreen } from "./pushed-screen.tsx";
import { useSpaceClosing } from "./space-close-context.ts";
import { SpaceMore } from "./space-more.tsx";
import { SpaceNewTab } from "./space-new-tab.tsx";
import { SPACE_TABS, type SpaceTab, SpaceNav } from "./space-nav.tsx";

export interface PhoneSpaceScreenProps {
  readonly connection: HcConnection;
  readonly space: ListedSpace;
  /** The view in view; Changes only where the space's machine keeps an inspector. */
  readonly tab: SpaceTab;
  /** Whether this screen slides in: only as the screen a push reaches. */
  readonly arrive: boolean;
  /** The list it was opened from, where its Back goes. */
  readonly section: PhoneSection;
  readonly terminals: readonly Session[];
  readonly changesView: ReactNode | null;
  readonly recent: string | null;
  /** The lists' own tab bar, which stays under the space (audit F1). */
  readonly rootBar: ReactNode;
  readonly onBack: () => void;
  readonly onSpaceBack: () => void;
  readonly onSpaceTab: (tab: SpaceTab) => void;
  readonly onFolder: (folder: string) => void;
  readonly onFile: (path: string) => void;
  readonly onPalette: () => void;
  readonly onOpen: (address: string) => void;
  readonly onOpenPanel: (tab: string, pane: string) => void;
  readonly onNew: () => void;
}

/**
 * A space on a phone: its nav bar and the segment of its views, the views in one TabPanel (switching glides the thumb in
 * place instead of playing push/pop slides; drilling into a subfolder, file or terminal still pushes), and the lists'
 * tab bar at its foot (audit F1, F2).
 */
export function PhoneSpaceScreen(props: PhoneSpaceScreenProps) {
  const { connection, space, tab } = props;
  const on = space.machine ?? null;
  const body =
    tab === "changes" ? (
      props.changesView
    ) : tab === "files" ? (
      <PhoneFilesScreen
        embedded
        connection={connection}
        root={space.dir}
        on={on}
        machine={space.machine ?? connection.hello.core.name}
        folder="/"
        arrive={false}
        onBack={props.onBack}
        onFolder={props.onFolder}
        onFile={props.onFile}
        onSearch={props.onPalette}
        recent={props.recent}
      />
    ) : (
      <PhoneSpace
        connection={connection}
        space={space}
        terminals={props.terminals}
        host={connection.hello.core.name}
        onOpen={props.onOpen}
        onOpenPanel={props.onOpenPanel}
        onNew={props.onNew}
      />
    );
  return (
    <PushedScreen arrive={props.arrive} onBack={props.onSpaceBack} className="bg-sidebar">
      <SpaceScreenNav
        space={space}
        tab={tab}
        terminals={props.terminals}
        host={connection.hello.core.name}
        from={props.section}
        onBack={props.onSpaceBack}
        onTab={props.onSpaceTab}
        changes={props.changesView !== null}
        onSearch={props.onPalette}
        onNew={props.onNew}
      />
      <main className="flex min-h-0 flex-1 flex-col">
        <TabPanel activeKey={tab} order={SPACE_TABS}>
          {body}
        </TabPanel>
      </main>
      {props.rootBar}
    </PushedScreen>
  );
}

/** The name Back from a Files folder shows: the folder it is in, or the space at the space's own folder. */
export function folderUp(folder: string, space: string): string {
  const up = folder.slice(0, folder.lastIndexOf("/"));
  return up === "" ? space : fileName(up);
}

/**
 * The space screen's nav bar, fed from the space in view: its line, its ⋯ and how many of its agents need the person.
 * On Files it also carries Search files: the embedded root folder has no header of its own to hold it.
 */
function SpaceScreenNav(props: {
  readonly space: ListedSpace;
  readonly tab: SpaceTab;
  readonly terminals: readonly Session[];
  readonly host: string;
  readonly from: PhoneSection;
  readonly onBack: () => void;
  readonly onTab: (tab: SpaceTab) => void;
  readonly changes: boolean;
  readonly onSearch: () => void;
  readonly onNew: () => void;
}) {
  const { space, terminals } = props;
  // A space whose layout takes no edits (its machine is offline) takes no new tab: + waits, disabled (#2455).
  const waiting = useSpaceClosing().refusal(space.id) !== null;
  const line = useSpaceLine(space, terminals, props.host);
  const inSpace = new Set(space.tabPanes.flat());
  return (
    <SpaceNav
      from={props.from}
      onBack={props.onBack}
      title={space.name}
      subtitle={line}
      actions={
        <>
          {props.tab === "files" ? (
            <IconButton
              label="Search files"
              size="md"
              icon={<Search />}
              className="rounded-full bg-selected"
              onClick={props.onSearch}
            />
          ) : null}
          <SpaceNewTab space={space.name} disabled={waiting} onNew={props.onNew} />
          <SpaceMore space={space} />
        </>
      }
      tab={props.tab}
      onTab={props.onTab}
      changes={props.changes}
      needsYou={needsYouCount(terminals.filter((each) => inSpace.has(each.address)))}
    />
  );
}
