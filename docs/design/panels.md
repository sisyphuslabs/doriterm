# Panels: panes that are not terminals

Status: design as built, 2026-11-30. Tracked in #3091 (Devices hub #3092, viewers #3099, browser #3100).

A pane in Doriterm shows either a terminal or a panel: the Devices hub, a file, image or PDF viewer, a web page. This
page says where a panel lives, what a client that does not know it does, and how a new kind is added.

## 1. herdr-core stores layouts and does not read them

herdr-core (hc) keeps the window layout as a named JSON document, `herdr-app`, with `doc.get` and `doc.set`: any JSON
value up to 1 MiB, written only at the version last read (`DocSetParams`, `packages/protocol/src/__generated__/hc-api.ts`).
hc never looks inside it. It has no list of pane kinds, no plugin registry and no capability negotiation. Every
client that draws the window (Doriterm web and desktop, herdr-app) reads the same document and gives it its meaning.

```mermaid
flowchart LR
  subgraph core["hc on the machine"]
    doc[("doc 'herdr-app'<br/>opaque JSON")]
    caps["capabilities<br/>terminal.*, file.*, machine.exec"]
  end
  web["Doriterm web / desktop"] -- doc.get / doc.set --> doc
  app["herdr-app"] -- doc.get / doc.set --> doc
  sdk["doriterm SDK (agents)<br/>dt.workspace.*, dt.devices.show"] -- doc.get / doc.set --> doc
  web -- reads files, runs commands --> caps
  relay["relay"] -. carries bytes only .- web
```

Meaning lives in two places only: in the clients, which know what a panel draws, and in hc's capabilities on the
machine that owns a resource (a file is read there, a command runs there). The relay carries encrypted bytes and
knows nothing of panels.

How Doriterm reads and writes that document (`packages/protocol/src/layout/document.ts` and the `document-*.ts` beside it, `sync.ts`):

- By herdr-app's own rules (`src/mirror.rs` there): a missing field takes its default; a field of the wrong type makes
  the whole document unreadable, and Doriterm then refuses every edit (`unwritable`) rather than write over what it
  could not read (`readDocument`, the `unreadable` phase in `sync.ts`).
- Writes are compare-and-set at the version read. On a conflict Doriterm reads the document again and makes the
  person's edit once more on the fresh copy, or drops it when it no longer applies; writes go one at a time
  (`LayoutDoc`). herdr-app instead writes its whole model (`src/mirror_sync.rs` there), which is why every field
  Doriterm does not use must go back exactly as it came.

## 2. A pane is a block

A tab's root is a tree of rows and columns whose leaves are blocks. A block holds one of two contents:

```json
{ "id": "p1", "type": "block", "content": { "terminal": "t3" } }
{ "id": "p2", "type": "block", "content": { "mod": "doriterm.file", "props": { "path": "~/notes.md", "on": "build-box" } } }
```

- `terminal` names a terminal on the document's machine.
- `mod` names a panel kind. This is the shape herdr-app's own panels (`files`, `changes`) already use, so both clients
  share one format.
- **A panel's state lives only in `content.props`.** herdr-app reads a mod block as exactly `mod` and `props`
  (`Content::Mod { name, props }` in herdr-app `src/layout.rs`), so anything else under `content` would be lost the
  next time herdr-app writes that tab. `props` round-trips through every client.

Parsing: `paneOf` in `packages/protocol/src/layout/tree.ts` reads `terminal`, `mod` and `props`; `modBlock(id, mod,
props)` writes one.

## 3. The `doriterm.` namespace

Every Doriterm panel is named `doriterm.<name>`. herdr-app's panels have bare names, so a Doriterm kind can never take
one of theirs, and a client can tell a Doriterm panel from someone else's by its name alone.

| Kind               | Props                                                     | Draws                                                                                                                                    | Opened from                                                                                                                                                                                                                                         |
| ------------------ | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `doriterm.devices` | none                                                      | every machine (hc's `connected`, `connecting`, `needs_login`, `unreachable`) and every paired device, one action each                    | sidebar Devices, palette Open Devices, phone Devices tab, `dt.devices.show()`                                                                                                                                                                       |
| `doriterm.file`    | `{ path, on?, root?, git? }`                              | a read-only text file                                                                                                                    | a file path a terminal prints (Settings, Links, File paths); Files, opened from the tab strip's + File, the palette's Open file or the inspector                                                                                                    |
| `doriterm.image`   | `{ path, on? }`                                           | an image, by extension                                                                                                                   | as above                                                                                                                                                                                                                                            |
| `doriterm.pdf`     | `{ path, on? }`                                           | a PDF                                                                                                                                    | as above                                                                                                                                                                                                                                            |
| `doriterm.browser` | `{ url }`                                                 | a web page; in the desktop app a view in its own session, in a browser tab an Open in new tab offer                                      | a web link Cmd/Ctrl-clicked in a terminal, beside it (Settings, Links, Web links: Browser pane, the desktop app's default; Shift with the click opens the system browser); the tab strip's + Browser and the palette's Open browser, as its own tab |
| `doriterm.files`   | `{ folder, on?, expanded?, selected?, filter?, places? }` | a folder's Files tree across connected machines, its open folders, selection, filter and per-machine places (`""` for this core) its own | the tab strip's + Files and the palette's Open Files, as its own tab, on the focused terminal's folder; a file opened from it goes beside it (#3394, #3421)                                                                                         |

- `path` is absolute or starts with `~/` (that machine's home); `on` is the machine (hc's name for it), absent for the
  document's own machine. `root` (the space folder the header shows `path` relative to) and `git` (its change mark,
  `M`, `A`, `D`, `R`, `U` or `?`) are set when Files opens the file (#3124). A viewer reads the file there through `machine.exec`, with the byte script shared with the
  host's MCP `file_read_bytes` (`packages/protocol/src/file-bytes.ts`), and stops at about 8 MB.
- `url` is http or https only; the desktop shell refuses anything else (`apps/desktop/src/shared/browser.ts`). The
  pane writes the address back to `props.url` as the page navigates, so a reload or another device reopens it there.
- One tab per target: opening a panel whose kind and target (`path` and `on`, or `url`) are already shown selects
  that tab instead of adding another (`samePanelTarget`, `apps/web/src/layout/layout-model.ts`).
- Where a pane opens, for every kind (#3330): opened from a pane (a link in a terminal's output, a file in Files, a
  diff's Open file) it goes beside the focused pane; opened from the app itself (the tab strip's +, the palette, the
  sidebar's Devices) it gets a tab of its own. Agents open panes through one SDK call, `dt.panes.open({ kind, ... })`.
- One viewer per kind beside: a file opened from Files or Cmd/Ctrl-clicked in a terminal's output opens beside the
  focused pane, in the row's even share (`splitEvenly`); a viewer of the same kind already in that tab shows the new
  file instead of a second pane being added, and one already showing it is only selected (`openPanel` with
  `beside`, #3195).

Where they are drawn: `apps/web/src/workspace/pane-slot.tsx` routes each kind; writes go through
`apps/web/src/panels/use-panels.ts` (`openPanel`, `closePanel`, `setPanelProps`).

### Multi-machine Files (#3421)

**Layout brief.** `FilesView` (shared by the inspector's Files tab and the `doriterm.files` pane) prioritizes machine
identity, current path, and the file tree with no extra cards or dashboards:

Layout: multi-machine Files - a machine rail beside a path toolbar, filter, and lazy tree; scroll owners:
`[data-slot=file-tree]` for files and `[data-slot=files-machine-rail] [role=listbox]` for machines. Below 480 px the
rail becomes a toolbar chip. Only an irreducibly long current folder scrolls horizontally within the path bar.
Anti-patterns: the toolbar scrolling away, a second vertical scroller around the tree, clipped current folders,
or horizontal overflow of the pane.

- **Responsive machine navigation (pane width via `ResizeObserver`, not global viewport).** At pane width `>= 480 px`, a
  left machine rail (`w-44`, 28 px desktop rows / 12 px labels, 44 px targets on coarse pointers) lists
  `useMachinesContext().entries` (this core first, then added machines in roster order) with state dot + label and
  independent vertical scrolling; it is one Tab stop (`ArrowUp`/`ArrowDown` move focus, `Enter` switches). Below
  `480 px` (including the 300 px inspector and 390 px phones), the rail collapses into a named machine chip selector in
  the path toolbar. Offline and reconnecting machines stay dimmed and selectable, and selecting one shows its reason
  (`machineCause`) with Reconnect instead of an empty tree.
- **Single path toolbar above filter and tree.** One toolbar holds the compact machine chip (when `< 480 px`), a Home
  button (`~`), and single-line width-measured breadcrumbs (`readHome` aliases home paths to `~`; outside-home absolute
  paths root at `/`; symbolic `~` works). Middle ancestors fold whole, left-to-right, into one clickable `…` menu; the
  current folder never folds or truncates.
- **Navigation and scroll ownership.** The file tree is the main vertical scroll owner, keyed per `(on, folder)` root so
  switching roots cannot flash old entries or accept stale async folder/marks/home results. Single-clicking a folder
  expands/collapses it; its Browse folder button, `Alt+ArrowDown`, or a double-click navigates into it.
  `Alt+ArrowUp` navigates to the parent and selects the folder
  just left (root stays root). Opening a file calls `openPanel(..., { beside: true })` with `root`, `git`, and explicit
  `on: ""` when local (which `panelOn` resolves to `null` for `machine.exec`, preventing a remote layout document from
  retargeting a local viewer). All Files read calls (`readFolder`, `readMarks`, `readHome`) use `null` for local.

**State table (`FilesState`, `packages/protocol/src/panels/state.ts`).**

| Field      | Type                               | Absent / empty meaning                | Transition & persistence rules                                                                                                                                                                                                                                                                                                                                          |
| ---------- | ---------------------------------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `folder`   | `string` (required, non-empty)     | Unreadable state (`null`)             | Active browsed root (`/` absolute or `~` / `~/…`). Updated on breadcrumb, Home (`~`), folder double-click, `Alt+ArrowUp`, or machine switch.                                                                                                                                                                                                                            |
| `on`       | `string` (optional)                | This connection's local machine       | Target machine name. Pane prop writes emit explicit `on: ""` when switching remote -> local (`readFilesState` parses `""` as absent).                                                                                                                                                                                                                                   |
| `places`   | `Readonly<Record<string, string>>` | No remembered per-machine folders yet | Key `""` is local; values are non-empty folder strings (malformed values parse as absent). Machine switch saves old folder, restores `places[next]` or `"~"`, and all subsequent tree/filter writes preserve `places`. In the inspector, presence of `places` (or a switched `on`) keeps explicit navigation/machine choice over the focused terminal's folder/machine. |
| `expanded` | `readonly string[]` (optional)     | No subfolders expanded                | Relative to `folder`. Reset when changing machine or root; updated on folder toggle.                                                                                                                                                                                                                                                                                    |
| `selected` | `readonly string[]` (optional)     | No row selected                       | Relative to `folder`. Reset on machine/root change, except `Alt+ArrowUp` which sets `[leftFolderName]` to highlight the folder just left.                                                                                                                                                                                                                               |
| `filter`   | `string` (optional, non-empty)     | No filter (`""` reads as absent)      | Reset when changing machine or root; omitted when cleared.                                                                                                                                                                                                                                                                                                              |

### Versioning

There is no version field. Props change only by adding optional fields; a field never changes meaning or type. A
change that would break older clients takes a new kind name (`doriterm.file2`), and the old kind keeps working until
no supported client writes it. `setPanelProps` merges into the existing props and keeps every field it did not set,
so a field written by a newer client survives an older one's edit.

### What each client does

| Client                    | `doriterm.*` panel it knows                   | `doriterm.*` panel it does not know                                                                                                               | Other unknown mod                                               |
| ------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Doriterm web and desktop  | draws it                                      | keeps the block; says "This version of Doriterm can't show the X panel. Update Doriterm, or open it on another device." with Close panel          | says "herdr-app's X panel opens in herdr-app." with Close panel |
| herdr-app (0.1.18)        | none                                          | draws "X did not load … Fix the files" in red (`src/window.rs`); leaves the block as written. A friendlier placeholder is herdrdev/herdr-app#1639 | its own mods                                                    |
| herdr TUI (`herdr` 0.9.5) | does not read the `herdr-app` document at all |                                                                                                                                                   |                                                                 |

The browser pane is the one kind that draws differently by surface: a page from another site cannot be shown inside
a web page, so in a browser tab it offers Open in new tab (design proposal, screen 3).

## 4. Unknown panels: keep, say, never rewrite

A client that meets a `mod` it cannot draw:

1. Keeps the block, its `props` and every other field exactly as read. Edits to other tabs and panes write the
   document as read with only their own change, so unknown fields survive them (`packages/protocol/src/layout/
document.test.ts`, the fixture with unknown fields).
2. Draws a placeholder in the pane's place that names the panel and what to do, and offers Close panel.
3. Removes the block only when the person presses Close panel (`closePanel`). It never drops, renames or "repairs" a
   block on load.

Covered by `apps/web/e2e/unknown-panel.e2e.ts`: an unknown `doriterm.*` block with props shows the update message and
closes on request. A Doriterm build from #3091 on that predates a panel kind keeps that block intact while it edits
the tabs around it, because edits replace only the nodes on their path and `paneOf` reads any `mod` as a pane.

## 5. Adding a panel kind

1. **Name** it `doriterm.<name>`; check that no herdr-app default mod has that name.
2. **Props**: write the schema in this page's table. Parse props where the pane reads them and treat anything that
   does not fit as the unknown-panel case above. The current kinds check each field's type in `pane-slot.tsx`; a new
   kind parses with a zod schema (zod is already a dependency of the web app).
3. **Draw** it: a component under `apps/web/src/<name>/`, routed in `pane-slot.tsx`; state that must survive a reload
   or reach another device goes through `setPanelProps`, never into component state alone.
4. **Open** it: a call on the machines context or an action in `apps/web/src/keys/actions.ts` (it then appears in the
   command palette), using `openPanel(mod, name, props)`.
5. **Agents**: a `dt.<area>.show()` (or `open`) in the doriterm SDK (skills/doriterm/scripts), going through
   the workspace journal so `dt.workspace.undo()` takes it back, as `dt.devices.show()` does
   (`scripts/src/devices.ts`). Every UI action has an SDK call.
6. **Links**: if a kind of link should open in it, add the link kind and target in `apps/web/src/links/link-targets.ts`
   and its row in Settings, Links; offer the target only where it works (`targetsFor`).
7. **Capabilities**: anything it reads or runs happens through hc on the machine that owns it (`machine.exec`,
   `file.read`), with its grants; never through the relay and never from the client's own machine by accident.
8. **Tests**: unit tests for its props and model; an e2e that opens it from its entry point and from a document
   another client wrote; the placeholder case is already covered for every unknown kind. A desktop-only kind gets a
   desktop e2e on the packaged app (`apps/desktop/e2e/browser-pane.e2e.ts`).
9. **Changelog** fragment and this page's table.

## 6. Limits and next

- **A remote machine's localhost in the browser pane.** The design's "via build-box" pane needs an hc capability that
  forwards a port on the pane's machine, whose bytes the relay carries without knowing what they are. hc has none yet;
  until then `localhost` in a browser pane is the computer running Doriterm.
- **Viewers read whole files.** A viewer reads at most about 8 MB through `machine.exec`, because hc keeps 8 MB of a
  program's output (`VIEW_LIMIT`, `apps/web/src/viewer/read-file.ts`); there is no streaming or paging for bigger files.
- **One document, one cap.** Panel state shares the `herdr-app` document with every tab, so it competes for the 1 MiB
  cap and for write conflicts with every other edit on that machine.
- **Props schemas in code.** The three current kinds check props field by field; moving them to one zod schema per
  kind, shared with the SDK, is the next cleanup.
- **Panels are built in, not plugins.** herdr-app's mods are local JavaScript files on the machine running the app,
  found by name in its mods folder. Doriterm has no such loader: every panel ships in the app and is reviewed with it,
  because a panel runs inside the app with its connection to every machine. A plugin model, if it comes, needs a
  sandbox and a grant model first; the `doriterm.` namespace leaves room for one (`<vendor>.<name>`).
- **herdr-app shows Doriterm panels as an error.** Tracked as herdrdev/herdr-app#1639: a "belongs to Doriterm"
  placeholder for `doriterm.*`, keeping the block untouched.

## 7. Questions to the person: `doriterm.asks`

An agent asks the person one question with choices through the skill's `dt.ask` (#5510). The question is a document of
the asking agent's own core, so it outlives the asking process, and every device that reads that core shows it: a card
over the workspace (`apps/web/src/ask/`), loaded only once a question is there.

`{ asks: [ask, ...] }`, one entry per key, oldest first:

| Field                                    | Written by | Meaning                                                                            |
| ---------------------------------------- | ---------- | ---------------------------------------------------------------------------------- |
| `key`, `question`, `choices`, `at`       | the agent  | the question; a choice is `{ label, description? }`, `at` is in ms                 |
| `id`                                     | the agent  | one round: asked again under its key after a withdrawal, a question gets a new one |
| `by: { kind: "agent", terminal }`        | the agent  | the terminal it says it runs in; missing outside one                               |
| `answer: { choice, device, client, at }` | a window   | the pressed choice's label; an answer that names no offered choice is none         |
| `withdrawn: { at }`                      | the agent  | no answer counts any more                                                          |
| `received: { at }`                       | the agent  | the first wait that took the answer                                                |

- A window writes `answer` only on the `id` its card showed, only while that round has neither `answer` nor `withdrawn`,
  at the version it read (`withAnswer`, `packages/protocol/src/panels/asks-doc.ts`). Of two presses, or of a press and a
  withdrawal, the first write wins and the other side reads what happened.
- Its text is untrusted: any program on the machine can write the document. The card names the asking terminal, draws
  control, format (bidi, zero-width) and separator characters as `U+FFFD`, and scrolls long text so that no choice is
  out of reach.
- The answer is not proof of a person, for the same reason: `dt.ask` is not an approval of something dangerous.
- A press in the first 400 ms after a question comes up answers nothing: it was meant for what was there before.
- In the desktop app a browser pane's page is drawn above everything, so its view steps aside while the card is open
  (`overlayOpen`, `apps/web/src/browser/browser-pane.tsx`).
- An assistant paired for MCP can neither read nor write this document (`OWNER_DOCUMENTS`, `apps/host/src/mcp/`).
- A closed app gets no push notice of a question: notices come from terminals' status events only.
