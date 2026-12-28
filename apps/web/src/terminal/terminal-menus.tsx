import { MenuItem, MenuSeparator, PointMenu, useToastManager } from "@doriface/ui";
import type { TerminalHandle, WTerm } from "@wterm/react";
import { type RefObject, useCallback, useMemo, useRef, useState } from "react";
import { bridgeMethod } from "../desktop/bridge.ts";
import { runAction } from "../keys/dispatcher.ts";
import { useLines } from "../roster/line-wait.ts";
import { resolveKeymap } from "../keys/keymap.ts";
import { useOverrides } from "../keys/keymap-store.ts";
import { currentPlatform } from "../keys/trigger.ts";
import { copySelectionText } from "./copy-pulse.ts";
import type { Point } from "./long-press.ts";
import { readClipboard } from "./paste-files.ts";
import { SelectionMenu } from "./selection-menu.tsx";
import { pasteInto } from "./terminal-port.ts";
import { type TerminalMenuOpen, terminalMenuEntries, useTerminalMenu } from "./terminal-menu.ts";
import { useLongPressSelect } from "./use-long-press-select.ts";

type Clipboard = { readonly text: string } | { readonly files: readonly File[] };

/**
 * The clipboard as the menu's Paste reads it. The desktop app's page holds no clipboard read permission, so its shell
 * reads the text on the person's click (as Paste invite does, #2656); a browser reads it itself.
 */
async function menuClipboard(scope: object = globalThis): Promise<Clipboard> {
  const shell = bridgeMethod("pasteText", scope);
  if (shell === null) return readClipboard(navigator.clipboard);
  const answer: unknown = await shell();
  const text = typeof answer === "object" && answer !== null ? Reflect.get(answer, "text") : undefined;
  if (typeof text !== "string") throw new Error("the shell read no clipboard");
  return { text };
}

interface TerminalMenusProps {
  /** The machine the terminal runs on (null: this core), where its New tab and its splits start. */
  readonly machine: string | null;
  readonly wt: WTerm | null;
  readonly handle: RefObject<TerminalHandle | null>;
  readonly trimCopy: boolean;
  readonly pasteFiles: (files: readonly File[]) => void;
  readonly browsing: boolean;
}

/** A held touch's Copy and Paste menu, and the right-click menu every terminal has (#3445). */
export function TerminalMenus({ machine, wt, handle, trimCopy, pasteFiles, browsing }: TerminalMenusProps) {
  const toasts = useToastManager();
  const waiting = useLines().of(machine);
  const overrides = useOverrides();
  /** Where a held touch lifted, while its menu of Copy and Paste is open. */
  const [selectAt, setSelectAt] = useState<Point | null>(null);
  const [menu, setMenu] = useState<TerminalMenuOpen | null>(null);
  /** An item ran: what it opened (the find bar, a new tab) keeps the keyboard instead of the terminal. */
  const acted = useRef(false);
  useLongPressSelect(wt, setSelectAt);
  useTerminalMenu(
    wt,
    useCallback((at: TerminalMenuOpen) => {
      acted.current = false;
      setMenu(at);
    }, []),
  );
  const giveBack = useCallback((): void => {
    if (!browsing) handle.current?.focus();
  }, [browsing, handle]);
  const entries = useMemo(() => {
    const platform = currentPlatform();
    const keymap = resolveKeymap(platform, overrides);
    return terminalMenuEntries({ selection: menu?.selection ?? "", readOnly: browsing, keymap, platform });
  }, [menu, browsing, overrides]);
  const run = (action: string, selection: string): void => {
    acted.current = true;
    if (action === "terminal.copy") {
      copySelectionText(handle.current?.instance?.element, selection, trimCopy);
      giveBack();
      return;
    }
    if (action === "terminal.paste") {
      const element = handle.current?.instance?.element;
      if (element === undefined) return;
      // A browser without the clipboard API throws instead of rejecting, so the call runs inside the promise chain.
      void Promise.resolve()
        .then(() => menuClipboard())
        .then(
          (read) => ("files" in read ? pasteFiles(read.files) : pasteInto(element, read.text)),
          () => toasts.add({ type: "warning", title: "Paste needs access to the clipboard" }),
        );
      giveBack();
      return;
    }
    runAction(action, "context_menu");
  };
  return (
    <>
      <SelectionMenu
        at={selectAt}
        handle={handle}
        trimCopy={trimCopy}
        pasteFiles={pasteFiles}
        onClose={() => {
          setSelectAt(null);
          giveBack();
        }}
        readOnly={browsing}
      />
      <PointMenu
        at={menu === null ? null : { x: menu.x, y: menu.y }}
        label="Terminal"
        onClose={() => {
          setMenu(null);
          if (!acted.current) giveBack();
        }}
      >
        {entries.map((entry) =>
          entry.kind === "separator" ? (
            <MenuSeparator key={`separator-${entry.before}`} />
          ) : (
            <MenuItem
              key={entry.action}
              disabled={!entry.enabled}
              waiting={entry.starts ? waiting : null}
              {...(entry.keys === undefined ? {} : { keys: entry.keys })}
              onClick={() => run(entry.action, menu?.selection ?? "")}
            >
              {entry.label}
            </MenuItem>
          ),
        )}
      </PointMenu>
    </>
  );
}
