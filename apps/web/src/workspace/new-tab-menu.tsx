import type { HcConnection } from "@doriface/client";
import type { TemplateInfo } from "@doriface/protocol";
import { MenuCaption, MenuItem, MenuSubmenu } from "@doriface/ui";
import { Bot, FileText, FolderOpen, GitBranch, Globe, History, MonitorSmartphone, SquareTerminal } from "lucide-react";
import { useEffect, useState } from "react";
import { useActionKeys } from "../keys/use-action-keys.ts";

// After the menu's own click handling, which focuses the item it closes on: what the choice starts (type-ahead's
// input for a new terminal) then keeps the keyboard from the first key typed. Still before the next key event.
const after = (action: () => void) => () => queueMicrotask(action);

/**
 * What the tab strip's + opens (#3201, #3330): every kind of pane, each as a tab of its own, listed as peers - a terminal
 * (with the agents hc can start under it, read each time the menu opens), a file, a changed file's diff, in the desktop
 * app a web page, Devices and Sessions. Ctrl+Shift+T stays a direct new tab; a new space is the sidebar's +.
 */
export function NewTabMenu(props: {
  readonly connection: HcConnection;
  readonly newTabKeys: readonly string[] | undefined;
  readonly openFileKeys: readonly string[] | undefined;
  readonly onNew: () => void;
  readonly onAgent: (template: string) => void;
  readonly onFile: () => void;
  /** Files cannot open now (no saved space in view, or its layout is still loading or takes no edits). */
  readonly fileDisabled: boolean;
  /** The space's folder as a Files pane (#3394). */
  readonly onFiles: () => void;
  /** A changed file's diff, picked from the space's changes. */
  readonly onDiff: () => void;
  readonly onDevices: () => void;
  readonly onSessions: () => void;
  /** A browser pane; given only where panes exist (the desktop app). */
  readonly onBrowser?: () => void;
  readonly openBrowserKeys?: readonly string[] | undefined;
}) {
  const { connection, newTabKeys, openFileKeys, onNew, onAgent, onFile, fileDisabled, onBrowser, openBrowserKeys } =
    props;
  const devicesKeys = useActionKeys("app.devices");
  const sessionsKeys = useActionKeys("app.sessions");
  const [agents, setAgents] = useState<readonly TemplateInfo[] | "failed" | null>(null);
  useEffect(() => {
    let live = true;
    connection.call("templates.list").then(
      (result) => live && setAgents(result.templates),
      () => live && setAgents("failed"),
    );
    return () => {
      live = false;
    };
  }, [connection]);
  return (
    <>
      <MenuSubmenu
        label="Terminal"
        icon={<SquareTerminal />}
        {...(newTabKeys === undefined ? {} : { keys: newTabKeys })}
        onClick={after(onNew)}
      >
        <MenuCaption>Start an agent</MenuCaption>
        {agents === null || agents === "failed" || agents.length === 0 ? (
          <MenuItem disabled>
            {agents === null
              ? "Checking installed agents…"
              : agents === "failed"
                ? "Could not load agents"
                : "No agents"}
          </MenuItem>
        ) : (
          agents.map((agent) => (
            <MenuItem key={agent.name} icon={<Bot />} onClick={after(() => onAgent(agent.name))}>
              {agent.name}
            </MenuItem>
          ))
        )}
      </MenuSubmenu>
      <MenuItem
        icon={<FileText />}
        {...(openFileKeys === undefined ? {} : { keys: openFileKeys })}
        disabled={fileDisabled}
        onClick={after(onFile)}
      >
        File
      </MenuItem>
      <MenuItem icon={<FolderOpen />} disabled={fileDisabled} onClick={after(props.onFiles)}>
        Files
      </MenuItem>
      <MenuItem icon={<GitBranch />} disabled={fileDisabled} onClick={after(props.onDiff)}>
        Diff
      </MenuItem>
      {onBrowser === undefined ? null : (
        <MenuItem
          icon={<Globe />}
          {...(openBrowserKeys === undefined ? {} : { keys: openBrowserKeys })}
          onClick={after(onBrowser)}
        >
          Browser
        </MenuItem>
      )}
      <MenuItem
        icon={<MonitorSmartphone />}
        {...(devicesKeys === undefined ? {} : { keys: devicesKeys })}
        onClick={after(props.onDevices)}
      >
        Devices
      </MenuItem>
      <MenuItem
        icon={<History />}
        {...(sessionsKeys === undefined ? {} : { keys: sessionsKeys })}
        onClick={after(props.onSessions)}
      >
        Sessions
      </MenuItem>
    </>
  );
}
