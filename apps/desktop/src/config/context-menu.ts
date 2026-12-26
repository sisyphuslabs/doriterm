import type { MenuItemConstructorOptions } from "electron";

/** The part of Electron's context-menu params the menu depends on. */
export interface ContextTarget {
  readonly isEditable: boolean;
  readonly selectionText: string;
  readonly editFlags: { readonly canCut: boolean; readonly canCopy: boolean; readonly canPaste: boolean };
}

/**
 * The native right-click menu: Cut, Copy, Paste and Select All in a text field, Copy over selected text, and no menu
 * elsewhere. Roles carry the platform's labels, shortcuts and enabled state.
 */
export function contextMenuTemplate(target: ContextTarget): MenuItemConstructorOptions[] {
  if (target.isEditable) {
    return [
      { role: "cut", enabled: target.editFlags.canCut },
      { role: "copy", enabled: target.editFlags.canCopy },
      { role: "paste", enabled: target.editFlags.canPaste },
      { type: "separator" },
      { role: "selectAll" },
    ];
  }
  return target.selectionText.trim() === "" ? [] : [{ role: "copy" }];
}

export interface BrowserContextTarget extends ContextTarget {
  readonly linkURL: string;
}

export interface BrowserContextActions {
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly cut: () => void;
  readonly copy: () => void;
  readonly paste: () => void;
  readonly selectAll: () => void;
  readonly copyLink: (url: string) => void;
  readonly back: () => void;
  readonly forward: () => void;
  readonly reload: () => void;
}

/**
 * The native right-click menu inside a browser pane's page: editing actions when in a text field or over selected text,
 * Copy Link over a link, and page navigation (Back, Forward, Reload).
 */
export function browserContextMenuTemplate(
  target: BrowserContextTarget,
  actions: BrowserContextActions,
): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  if (target.isEditable) {
    items.push(
      { label: "Cut", enabled: target.editFlags.canCut, click: actions.cut },
      { label: "Copy", enabled: target.editFlags.canCopy, click: actions.copy },
      { label: "Paste", enabled: target.editFlags.canPaste, click: actions.paste },
      { label: "Select All", click: actions.selectAll },
    );
  } else if (target.selectionText.trim() !== "") {
    items.push({ label: "Copy", click: actions.copy });
  }
  const link = target.linkURL.trim();
  if (link !== "") items.push({ label: "Copy Link", click: () => actions.copyLink(link) });
  if (items.length > 0) items.push({ type: "separator" });
  items.push(
    { label: "Back", enabled: actions.canGoBack, click: actions.back },
    { label: "Forward", enabled: actions.canGoForward, click: actions.forward },
    { label: "Reload", click: actions.reload },
  );
  return items;
}
