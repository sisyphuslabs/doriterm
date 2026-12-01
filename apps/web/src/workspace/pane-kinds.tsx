import type { HcConnection } from "@doriface/client";
import type { JsonObject } from "@doriface/protocol";
import { DEVICES_MOD } from "@doriface/protocol/layout";
import { PANEL_MODS, readBrowserZoom, readViewerState } from "@doriface/protocol/panels";
import { Button } from "@doriface/ui";
import {
  FileImage,
  FileText,
  GitBranch,
  Globe,
  History,
  MonitorSmartphone,
  Puzzle,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { BROWSER_MOD } from "../browser/browser-kind.ts";
import { BrowserPane } from "../browser/browser-pane.tsx";
import { shownAddress } from "../browser/browser-bridge.ts";
import type { PaneGrant } from "../browser/use-agent-grant.ts";
import { CHANGES_MOD } from "../changes/changes-kind.ts";
import { DiffPane } from "../changes/diff-pane.tsx";
import { DevicesHub } from "../devices/devices-hub.tsx";
import { SessionsPanel } from "../sessions/sessions-panel.tsx";
import { fileName, viewerKindOfMod } from "../viewer/viewer-kind.ts";
import { ViewerNamesFile } from "../viewer/viewer-header.tsx";
import { ViewerPane } from "../viewer/viewer-pane.tsx";
import type { PaneActions } from "./pane-slot.tsx";
import type { PaneSends } from "./pane-sends.ts";

/** What a kind's body is drawn with: its pane's place, its props as the layout document holds them, and its tab's actions. */
export interface PaneBodyContext {
  readonly connection: HcConnection;
  readonly tab: string;
  readonly pane: string;
  readonly mod: string;
  readonly props: JsonObject | null;
  readonly shown: boolean;
  /** The tab holds more than one pane, so the frame's header names this one. */
  readonly split: boolean;
  readonly actions: PaneActions;
  readonly sends: PaneSends;
  readonly grant: PaneGrant | null;
}

/** One kind of pane: only what it shows. The pane frame owns everything else (header, close, split, drag, focus, zoom). */
export interface PaneKind {
  readonly id: string;
  readonly icon: LucideIcon;
  /** Whether this kind draws the block: its mod, and the props it needs. */
  readonly draws: (mod: string, props: JsonObject | null) => boolean;
  readonly title: (ctx: PaneBodyContext) => string;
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
  title: (ctx) => fileName(text(ctx.props, "path") ?? ""),
  body: (ctx) => (
    <ViewerNamesFile.Provider value={false}>
      <ViewerPane
        connection={ctx.connection}
        kind={viewerKindOfMod(ctx.mod) ?? "text"}
        path={text(ctx.props, "path") ?? ""}
        on={text(ctx.props, "on")}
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
  title: (ctx) => text(ctx.props, "path") ?? "Changes",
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
        on={text(ctx.props, "on")}
        mode={ctx.props?.["mode"] === "split" ? "split" : "inline"}
        onMode={(mode) => setProps(ctx)({ mode })}
        wrap={ctx.props?.["wrap"] !== false}
        onWrap={(wrap) => setProps(ctx)({ wrap })}
        openPanel={ctx.actions.openPanel}
      />
    );
  },
};

const browser: PaneKind = {
  id: "browser",
  icon: Globe,
  draws: (mod, props) => mod === BROWSER_MOD && text(props, "url") !== null,
  title: (ctx) => shownAddress(text(ctx.props, "url") ?? "") || "New page",
  body: (ctx) => (
    <BrowserPane
      id={`${ctx.tab}/${ctx.pane}`}
      url={text(ctx.props, "url") ?? ""}
      via={text(ctx.props, "via")}
      zoom={readBrowserZoom(ctx.props?.["zoom"])}
      shown={ctx.shown}
      onNavigated={(url) => setProps(ctx)({ url })}
      grant={ctx.grant}
      onGranted={(key, endpoint) => ctx.actions.answerGrant(ctx.tab, ctx.pane, key, endpoint)}
      onTakeBack={() => ctx.actions.takeBack(ctx.tab, ctx.pane)}
    />
  ),
};

const devices: PaneKind = {
  id: "devices",
  icon: MonitorSmartphone,
  draws: (mod) => mod === DEVICES_MOD,
  title: () => "Devices",
  body: (ctx) => <DevicesHub heading={!ctx.split} />,
};

const sessions: PaneKind = {
  id: "sessions",
  icon: History,
  draws: (mod) => mod === PANEL_MODS.sessions,
  title: () => "Sessions",
  body: (ctx) => (
    <SessionsPanel connection={ctx.connection} host={{ ...ctx.actions, typeWhenShown: ctx.sends.typeWhenShown }} />
  ),
};

/** A panel this build cannot draw is kept in the document (another client wrote it); it says whose it is (#3091). */
const unknown: PaneKind = {
  id: "unknown",
  icon: Puzzle,
  draws: () => true,
  title: (ctx) => (ctx.mod.startsWith("doriterm.") ? ctx.mod.slice("doriterm.".length) : ctx.mod),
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
export const PANE_KINDS: readonly PaneKind[] = [image, viewer, diff, browser, devices, sessions, unknown];

export const paneKindOf = (mod: string, props: JsonObject | null): PaneKind =>
  PANE_KINDS.find((kind) => kind.draws(mod, props)) ?? unknown;
