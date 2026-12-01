import type { HcConnection } from "@doriface/client";
import type { TemplateInfo } from "@doriface/protocol";
import { MenuCaption, MenuItem, MenuSubmenu } from "@doriface/ui";
import { Bot, FileText, Globe, SquareTerminal } from "lucide-react";
import { useEffect, useState } from "react";

// After the menu's own click handling, which focuses the item it closes on: what the choice starts (type-ahead's
// input for a new terminal) then keeps the keyboard from the first key typed. Still before the next key event.
const after = (action: () => void) => () => queueMicrotask(action);

/**
 * What the tab strip's + opens (#3201): a terminal, with the agents hc can start under it (its templates, read each
 * time the menu opens), a file, and in the desktop app a browser. Ctrl+Shift+T stays a direct new tab; a new space is the sidebar's +.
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
  /** A browser pane; given only where panes exist (the desktop app). */
  readonly onBrowser?: () => void;
  readonly openBrowserKeys?: readonly string[] | undefined;
}) {
  const { connection, newTabKeys, openFileKeys, onNew, onAgent, onFile, fileDisabled, onBrowser, openBrowserKeys } =
    props;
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
      {onBrowser === undefined ? null : (
        <MenuItem
          icon={<Globe />}
          {...(openBrowserKeys === undefined ? {} : { keys: openBrowserKeys })}
          onClick={after(onBrowser)}
        >
          Browser
        </MenuItem>
      )}
    </>
  );
}
