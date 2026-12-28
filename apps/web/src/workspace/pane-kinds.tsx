import type { HcConnection } from "@doriface/client";
import type { JsonObject } from "@doriface/protocol";
import { DEVICES_MOD, REMOTE_TERMINAL_MOD } from "@doriface/protocol/layout";
import { PANEL_MODS, readBrowserZoom, readFilesState, readViewerState } from "@doriface/protocol/panels";
import { Button } from "@doriface/ui";
import {
  FileImage,
  FileText,
  FolderOpen,
  GitBranch,
  Globe,
  History,
  MonitorSmartphone,
  Puzzle,
  SquareTerminal,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { BROWSER_MOD } from "../browser/browser-kind.ts";
import { BrowserPane } from "../browser/browser-pane.tsx";
import { shownAddress } from "../browser/browser-bridge.ts";
import { typedProps } from "../browser/browser-route.ts";
import type { PaneGrant } from "../browser/use-agent-grant.ts";
import type { BrowserEndpoint } from "@doriface/protocol/panels";
import { CHANGES_MOD } from "../changes/changes-kind.ts";
import { DiffPane } from "../changes/diff-pane.tsx";
import { DevicesHub } from "../devices/devices-hub.tsx";
import { FilesView } from "../files/files-view.tsx";
import { SessionsPanel } from "../sessions/sessions-panel.tsx";
import { fileName, viewerKindOfMod } from "../viewer/viewer-kind.ts";
import { ViewerNamesFile } from "../viewer/viewer-context.ts";
import { ViewerPane } from "../viewer/viewer-pane.tsx";
import { panelOn } from "./panel-on.ts";
import type { Panels } from "../panels/use-panels.ts";
import type { PaneSends } from "./pane-sends.ts";

/** What a kind's body asks of its layout, by tab key and pane id: the same object on every render, on a phone too. */
export interface PanelActions {
  readonly closePanel: (tab: string, pane: string) => void;
  readonly setPanelProps: (tab: string, pane: string, props: JsonObject) => void;
  /** Shows a terminal in the layout, its own tab or the one already showing it (Sessions' Show). */
  readonly show: (address: string) => void;
  /** Shows a terminal in a pane beside this one (Sessions' Peek), or where `show` puts it when it cannot go there. */
  readonly showBeside: (address: string, tab: string, pane: string) => void;
  /** The name of the space whose tab shows this terminal, as the sidebar lists it; undefined when no tab shows it. */
  readonly spaceOf: (address: string) => string | undefined;
  /** Where a terminal sits in its machine's layout, in words ("was in tab api, left half"); undefined when shown nowhere. */
  readonly placeOf: (address: string) => string | undefined;
  /** Edits one machine's layout document (undefined: this one), as a restore puts a terminal back in its pane. */
  readonly editLayout: (machine: string | undefined, edit: (doc: JsonObject) => JsonObject | null) => Promise<unknown>;
  /** Opens a panel (a viewer, say) beside the focused pane, as the Files tab does. */
  readonly openPanel: Panels["openPanel"];
  /** Answers an agent's grant on a browser pane with where this app listens for it (#3207). */
  readonly answerGrant: (tab: string, pane: string, key: string, endpoint: BrowserEndpoint) => void;
  /** Writes into a browser pane's hold, as the person's side of a hand-over does (#5510). */
  readonly editHold: Panels["editHold"];
  /** The person takes a browser pane back from the agent driving it. */
  readonly takeBack: (tab: string, pane: string) => void;
}

/** What a kind's body is drawn with: its pane's place, its props as the layout document holds them, and its tab's actions. */
export interface PaneBodyContext {
  readonly connection: HcConnection;
  /** The machine whose layout document holds the pane (its window), as this core names it; null for this core's own. */
  readonly machine: string | null;
  readonly tab: string;
  readonly pane: string;
  readonly mod: string;
  readonly props: JsonObject | null;
  readonly shown: boolean;
  /** The pane's frame shows its title (a split tab's header, a phone's pane screen): the body need not say it again. */
  readonly titled: boolean;
  readonly actions: PanelActions;
  /** Types into a terminal once a view shows it (a restored command from Sessions). */
  readonly sends: Pick<PaneSends, "typeWhenShown">;
  readonly grant: PaneGrant | null;
  /** An agent's hand-over of this browser pane to the person, as its hold carries it (#5510). */
  readonly given?: JsonObject | null;
  /** The body says whether the person has its page now: only it knows, since a hold can be written over (#5510). */
  readonly onTurn?: (yours: boolean) => void;
  /**
   * Focuses the pane, for a body whose clicks never reach the page (a browser pane's native view, #3331); absent where the
   * pane is the only one on screen.
   */
  readonly focus?: () => void;
}

/** One kind of pane: only what it shows. The pane frame owns everything else (header, close, split, drag, focus, zoom). */
export interface PaneKind {
  readonly id: string;
  readonly icon: LucideIcon;
  /** Whether this kind draws the block: its mod, and the props it needs. */
  readonly draws: (mod: string, props: JsonObject | null) => boolean;
  readonly title: (mod: string, props: JsonObject | null) => string;
  readonly body: (ctx: PaneBodyContext) => ReactNode;
}

const text = (props: JsonObject | null, key: string): string | null => {
  const value = props?.[key];
  return typeof value === "string" ? value : null;
};

const setProps = (ctx: PaneBodyContext) => (patch: JsonObject) => ctx.actions.setPanelProps(ctx.tab, ctx.pane, patch);

const viewer: PaneKind = {
  id: "viewer",
  icon: FileText,
  draws: (mod, props) => viewerKindOfMod(mod) !== null && text(props, "path") !== null,
  title: (_mod, props) => fileName(text(props, "path") ?? ""),
  body: (ctx) => (
    <ViewerNamesFile.Provider value={false}>
      <ViewerPane
        connection={ctx.connection}
        kind={viewerKindOfMod(ctx.mod) ?? "text"}
        path={text(ctx.props, "path") ?? ""}
        on={panelOn(ctx.props, ctx.machine)}
        control={{ state: readViewerState(ctx.props), onChange: setProps(ctx) }}
      />
    </ViewerNamesFile.Provider>
  ),
};

const image: PaneKind = {
  ...viewer,
  id: "image",
  icon: FileImage,
  draws: (mod, props) => mod === PANEL_MODS.viewer.image && viewer.draws(mod, props),
};

const diff: PaneKind = {
  id: "diff",
  icon: GitBranch,
  draws: (mod, props) => mod === CHANGES_MOD && text(props, "folder") !== null,
  title: (_mod, props) => text(props, "path") ?? "Changes",
  body: (ctx) => {
    const folder = text(ctx.props, "folder") ?? "";
    const path = text(ctx.props, "path");
    if (path === null)
      return (
        <section
          aria-label="Changes panel"
          className="flex min-h-0 min-w-0 flex-1 items-center justify-center p-4 text-sm text-muted-foreground"
        >
          <p>Pick a file in Changes to see its diff.</p>
        </section>
      );
    return (
      <DiffPane
        connection={ctx.connection}
        folder={folder}
        path={path}
        on={panelOn(ctx.props, ctx.machine)}
        written={text(ctx.props, "on")}
        mode={ctx.props?.["mode"] === "split" ? "split" : "inline"}
        onMode={(mode) => setProps(ctx)({ mode })}
        wrap={ctx.props?.["wrap"] !== false}
        onWrap={(wrap) => setProps(ctx)({ wrap })}
        openPanel={ctx.actions.openPanel}
      />
    );
  },
};

/** A folder's Files as a pane (#3394): its open folders, selection and filter are this block's props, its own. */
const files: PaneKind = {
  id: "files",
  icon: FolderOpen,
  draws: (mod, props) => mod === PANEL_MODS.files && readFilesState(props) !== null,
  title: (_mod, props) => fileName((text(props, "folder") ?? "").replace(/\/+$/, "")) || "Files",
  body: (ctx) => {
    const saved = readFilesState(ctx.props) ?? undefined;
    const folder = saved?.folder ?? "";
    return (
      <FilesView
        key={`${ctx.tab}:${ctx.pane}`}
        connection={ctx.connection}
        folder={folder}
        on={saved?.on ?? null}
        saved={saved}
        // Props merge into the block, so a field the state leaves out is written empty (read as absent), not kept.
        save={(next) => setProps(ctx)({ on: "", expanded: [], selected: [], filter: "", ...next })}
        openPanel={ctx.actions.openPanel}
      />
    );
  },
};

const browser: PaneKind = {
  id: "browser",
  icon: Globe,
  draws: (mod, props) => mod === BROWSER_MOD && text(props, "url") !== null,
  title: (_mod, props) => shownAddress(text(props, "url") ?? "") || "New page",
  body: (ctx) => (
    <BrowserPane
      id={`${ctx.tab}/${ctx.pane}`}
      core={ctx.connection.hello.core.id}
      url={text(ctx.props, "url") ?? ""}
      via={text(ctx.props, "via") || null}
      home={text(ctx.props, "core") || null}
      zoom={readBrowserZoom(ctx.props?.["zoom"])}
      shown={ctx.shown}
      onNavigated={(url, home) => setProps(ctx)(typedProps(ctx.props, url, home))}
      onZoom={(factor) => setProps(ctx)({ zoom: factor })}
      {...(ctx.focus === undefined ? {} : { onFocus: ctx.focus })}
      grant={ctx.grant}
      onGranted={(key, endpoint) => ctx.actions.answerGrant(ctx.tab, ctx.pane, key, endpoint)}
      given={ctx.given ?? null}
      onTurn={ctx.onTurn}
      editHold={(edit) => ctx.actions.editHold(ctx.tab, ctx.pane, edit)}
    />
  ),
};

const devices: PaneKind = {
  id: "devices",
  icon: MonitorSmartphone,
  draws: (mod) => mod === DEVICES_MOD,
  title: () => "Devices",
  body: (ctx) => <DevicesHub heading={!ctx.titled} />,
};

const sessions: PaneKind = {
  id: "sessions",
  icon: History,
  draws: (mod) => mod === PANEL_MODS.sessions,
  title: () => "Sessions",
  body: (ctx) => (
    <SessionsPanel
      connection={ctx.connection}
      host={{
        ...ctx.actions,
        peek: (address) => ctx.actions.showBeside(address, ctx.tab, ctx.pane),
        typeWhenShown: ctx.sends.typeWhenShown,
      }}
      heading={!ctx.titled}
    />
  ),
};

/**
 * A borrowed pane whose machine this core has not added (layout-model.ts resolves every other one to a terminal): its
 * block stays in the document, since the devices that reach that machine show its terminal there.
 */
const awayTerminal: PaneKind = {
  id: "away-terminal",
  icon: SquareTerminal,
  draws: (mod) => mod === REMOTE_TERMINAL_MOD,
  title: () => "Terminal",
  body: (ctx) => (
    <section
      aria-label="Terminal on another machine"
      className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-3 p-4 text-center text-sm text-muted-foreground"
    >
      <p className="max-w-measure">
        This terminal runs on a machine this computer has not added. It keeps running there; add that machine in
        Settings to use it here.
      </p>
      <Button size="sm" onClick={() => ctx.actions.closePanel(ctx.tab, ctx.pane)}>
        Close panel
      </Button>
    </section>
  ),
};

/** A panel this build cannot draw is kept in the document (another client wrote it); it says whose it is (#3091). */
const unknown: PaneKind = {
  id: "unknown",
  icon: Puzzle,
  draws: () => true,
  title: (mod) => (mod.startsWith("doriterm.") ? mod.slice("doriterm.".length) : mod),
  body: (ctx) => (
    <section
      aria-label={`${ctx.mod} panel`}
      className="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-3 p-4 text-center text-sm text-muted-foreground"
    >
      <p className="max-w-measure">
        {ctx.mod.startsWith("doriterm.")
          ? `This version of Doriterm can't show the ${ctx.mod.slice("doriterm.".length)} panel. Update Doriterm, or open it on another device.`
          : `herdr-app's ${ctx.mod} panel opens in herdr-app.`}
      </p>
      <Button size="sm" onClick={() => ctx.actions.closePanel(ctx.tab, ctx.pane)}>
        Close panel
      </Button>
    </section>
  ),
};

/** Every kind of pane besides the terminal, the first that draws a block drawing it; `unknown` takes the rest. */
export const PANE_KINDS: readonly PaneKind[] = [
  image,
  viewer,
  diff,
  files,
  browser,
  devices,
  sessions,
  awayTerminal,
  unknown,
];

export const paneKindOf = (mod: string, props: JsonObject | null): PaneKind =>
  PANE_KINDS.find((kind) => kind.draws(mod, props)) ?? unknown;
