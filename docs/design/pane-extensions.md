# Panes that are not terminals

Status: design record of what ships, 2026-11-30. It covers the Devices hub, the viewers and the browser pane (#3091,
#3092, #3099, #3100).

Doriterm draws a pane either as a terminal or as a panel: the Devices hub, a file, image or PDF viewer, or a web page.
This document says where hc keeps those panes, what a panel's block looks like, what each Doriterm panel is, what a
client does with a panel it cannot draw, and how to add a new one.

## Where hc keeps a layout

hc does not know what a pane is. It keeps named JSON documents and nothing more:

- `doc.get` reads a document and its version, zero when it was never written. `doc.set` writes one only if the
  version it names still matches, persists it atomically and emits a `doc` event. A value is at most 1 MiB once
  serialized, and `null` deletes it but keeps its version. Both take an optional `on` that selects another machine.
  Source: `packages/protocol/schema/hc.openrpc.json` (the `doc.get` and `doc.set` methods).
- Spaces, tabs and split trees live in one document per machine, named `herdr-app`, the one herdr-app writes
  (`LAYOUT_DOC`, `packages/protocol/src/layout/document.ts`). Doriterm reads it by herdr-app's own rules
  (`src/mirror.rs` there): a missing field takes its default, and a field of the wrong type makes the whole document
  unreadable, and Doriterm then refuses to write it rather than write over what it could not read (`readDocument`;
  the `unreadable` phase in `sync.ts` makes every edit fail as `unwritable`).
- Writes are compare-and-set at the version that was read. On a conflict Doriterm reads the document again and makes
  the person's edit once more on the fresh copy, or drops it when it no longer applies; writes go one at a time
  (`LayoutDoc`, `packages/protocol/src/layout/sync.ts`). herdr-app writes its whole model instead
  (`src/mirror_sync.rs` there), which is why Doriterm must keep every field it does not use.

Everything a pane means is decided by the client that draws it.

## The block format

A tab's `root` is a tree of nodes (`packages/protocol/src/layout/node.ts`). `row` and `column` lay children out by
weight, `stack` shows one child, and a `block` is one pane. A block's `content` is one of two shapes:

```json
{ "id": "p…", "type": "block", "content": { "terminal": "<address>" } }
{ "id": "p…", "type": "block", "content": { "mod": "doriterm.browser", "props": { "url": "https://example.com" } } }
```

- `terminal` names the terminal it shows (`terminalBlock`, `packages/protocol/src/layout/tree.ts`).
- `mod` names a panel kind, and `props` is that panel's own state (`modBlock`, same file). This is the shape
  herdr-app writes for its `files` and `changes` panels, so Doriterm's panels use it too. A panel keeps its state
  only in `content.props`: that is the place herdr-app keeps for a panel, so a tab herdr-app saves keeps it.
- Doriterm reads a pane as `{ id, terminal, mod, props }` (`PaneRef`, `paneOf` in `tree.ts`). A block with neither
  field is not a pane.
- Nodes stay the JSON objects that were read. An edit replaces only the objects on its path, and `withField` keeps
  herdr-app's sorted key order, so every field another client wrote goes back as it came (`node.ts`, `editTab` in
  `document.ts`). Doriterm never writes a tree herdr-app could not read in full (`problemIn`).

## Doriterm's panels

Every Doriterm panel is named under `doriterm.`, so another client can tell whose it is.

| `mod`              | What it shows                                                                 | `props`         | Defined in                                            |
| ------------------ | ----------------------------------------------------------------------------- | --------------- | ----------------------------------------------------- |
| `doriterm.devices` | The Devices hub: every machine and paired device with its state               | none            | `DEVICES_MOD`, `packages/protocol/src/layout/tree.ts` |
| `doriterm.file`    | A file as text; binary files (a NUL in the first 8 KiB) are not shown as text | `{ path, on? }` | `VIEWER_MODS`, `apps/web/src/viewer/viewer-kind.ts`   |
| `doriterm.image`   | An image (png, jpg, gif, webp, svg, avif, bmp)                                | `{ path, on? }` | same                                                  |
| `doriterm.pdf`     | A PDF                                                                         | `{ path, on? }` | same                                                  |
| `doriterm.browser` | A web page                                                                    | `{ url }`       | `BROWSER_MOD`, `apps/web/src/browser/browser-kind.ts` |

- `on` names the machine the file is on; without it the file is on the machine whose layout holds the tab. A viewer
  reads the file with `machine.exec` on that machine and reads at most about 8 MB, because hc keeps 8 MB of a
  program's output (`VIEW_LIMIT`, `apps/web/src/viewer/read-file.ts`). A bigger file says it is too large.
- The extension picks the viewer: `pdf` opens in `doriterm.pdf`, a known image type in `doriterm.image`, anything else
  in `doriterm.file` (`viewerKind`).
- The browser pane keeps the address it is on in `props.url`, so the layout reopens it where it was. In the desktop
  app the page runs in a `WebContentsView` with its own session, laid over the pane
  (`apps/desktop/src/main/browser-views.ts`). A browser tab cannot show another site inside the app, so on the web the
  pane offers to open the page in a new tab (`apps/web/src/browser/browser-pane.tsx`).
- Panels open through `openPanel(mod, name, props)` (`apps/web/src/workspace/use-panels.ts`). It shows the tab that
  already holds the same panel for the same target, or adds a tab after the selected one. `closePanel` takes the pane
  out, and the tab with it when it was the only pane. `setPanelProps` merges into `content.props` and keeps every
  other key. The workspace opens Devices, links and files this way (`apps/web/src/workspace/workspace.tsx`).
- `apps/web/src/workspace/pane-slot.tsx` is the one place that decides what a block draws.

## A panel this client cannot draw

A client that meets a `mod` it does not know keeps the block and draws a placeholder in its place. It never removes
the block, never rewrites its `props`, and never turns it into something else.

- In Doriterm, an unknown `doriterm.*` panel says "This version of Doriterm can't show the X panel. Update Doriterm,
  or open it on another device." Another client's panel says it opens in that client, for example herdr-app's
  `files`. Both offer **Close panel**, which is the only edit made to them, and only on request
  (`pane-slot.tsx`; tested in `apps/web/e2e/unknown-panel.e2e.ts`, which also checks the state survives).
- Observed by hand on 2026-11-30: herdr-app 0.1.18 shows a Doriterm tab and draws its panel as "doriterm.devices did not load". It does not change the
  document, so the block and its state stay.
- The herdr TUI does not read the `herdr-app` document at all, so a panel tab does not show there.

A Doriterm build from #3091 on that predates a panel kind still keeps that block intact while it edits the tabs around it, because
edits replace only the nodes on their path and `paneOf` reads any `mod` as a pane.

## Adding a panel

1. Name the kind `doriterm.<name>` and export the constant next to the code that draws it, as `BROWSER_MOD` and
   `VIEWER_MODS` are. Put it in `packages/protocol/src/layout/tree.ts` only if code outside the web app needs it.
2. Decide its `props`. Keep everything the panel must reopen with there and nothing else; plain JSON, small, since the
   whole document is capped at 1 MiB. Read every field defensively: an older or newer client may have written it.
3. Draw it in `apps/web/src/workspace/pane-slot.tsx`, before the placeholder. Fall through to the placeholder when a
   needed prop is missing or of the wrong type, so a broken block never takes the tab down.
4. Open it with `openPanel` and save its state with `setPanelProps`. Never write the document another way.
5. Test what it draws and that a document holding it round-trips untouched. Extend
   `apps/web/e2e/unknown-panel.e2e.ts`'s pattern; a desktop-only panel gets an Electron e2e such as
   `apps/desktop/e2e/browser-pane.e2e.ts`.
6. Add a changelog fragment (`changes/README.md`).

## Limits

- herdr-app and the herdr TUI cannot draw Doriterm panels: herdr-app shows its failed-load notice, the TUI shows
  nothing. A panel is usable in Doriterm only.
- A browser pane cannot open another machine's `localhost`; that needs port forwarding in hc, which does not exist yet.
- On the web the browser pane cannot show the page inside the app; it can only open it in a new tab.
- Viewers read whole files up to about 8 MB through `machine.exec`; there is no streaming or paging for bigger files.
- Panel state shares the `herdr-app` document with every tab, so it competes for the 1 MiB cap and for write
  conflicts with every other edit on that machine.
- No file explorer or git panel exists yet; those are proposals in the extension design, not shipped kinds.
