# The Doriterm window

Every call here reads or writes ONE machine's window layout. Handles and errors: `sdk.md`.

Holds for every section:

- **Journal**: each window write is one journal entry; `dt.workspace.undo()` takes it back.
- **The person's own terminal**: a tab or pane showing it changes ONLY with `asked` (their own words, said in this session), and only in calls that take `asked`. Two things are no such change: the view of a file or browser pane you name (page, zoom, find, selection), and a stopped session that comes back in the pane it had. The same holds in a tab whose terminal the core no longer knows.
- **CLI / MCP**: each section's calls also run as the CLI group and MCP tools it names.

## Workspaces

- Each machine's core holds the layout document the window draws: `value.spaces[]`, each `{ id, name, folder, tabs[] }`, each tab a tree whose leaves name a terminal on that machine. The core names it `herdr-app`: a document name, not a program this skill needs.
- ONLY this document moves a tab; an hc label does not. Writes carry the document version: a write that loses a race replans on the newer one. The `herdr workspace` store (ids like `w46`) is a different store, NEVER the target.
- Window-changing calls take `{ on, dryRun }` → `{ machine, label, ops, notes, skipped, written }`. `spaces({ on })` → the report in the table. `history({ on })` → the journal's two stacks `{ done, undone }`, each in the order of the writes.
- `machine` = older name for `on`, still works; the two naming different machines: `usage` (code `conflicting_options`).
- A space = its id from `spaces()` or its name. Unnamed spaces all share the name `""`: take the id. `ambiguous` lists the ids of the spaces that share a name.
- A tab = tab id, terminal address or tab name. Roster-machine prefix (`build/t3`): acts on that machine's window. `usage`: targets on two machines in one call, or prefixed mixed with unprefixed.
- With `on` named, a prefix that is not that machine is part of a tab name. `ambiguous` (use the tab id): without `on`, a prefixed target (`build/t3`) that is also a local tab's name; with `machine` named, a tab there named exactly the whole prefixed text; any name two tabs share.

| Call | Does |
|---|---|
| `dt.workspace.spaces()` | spaces, tabs, their terminals; each terminal: `known`, `opener` (`person` or `agent`; undefined when the core no longer knows it), `protected` (true when a person opened it, and for one the core no longer knows) |
| `dt.workspace.ensureSpace(name, { folder, before, after, at })` | creates the space when absent, at that place; with a place, an existing space moves there |
| `dt.workspace.open(folder, { on, name, dryRun })` | opens an absolute folder (a git worktree, say) as a space, like the Worktrees tab. A space already showing it (its first terminal is in that folder, else its own folder is): nothing changes, the note names that space. Else a shell starts there and a new space holds its tab, one journaled change; a call overtaken by another ends its shell |
| `dt.workspace.moveSpace(space, { before, after, at })` | moves a space; a place is required |
| `dt.workspace.show(terminal, space, { name, before, after, at })` | shows a terminal as a tab, once, at that place; one that has ended, one shown in another space (use `move`) and the person's own are refused |
| `dt.workspace.hide(tab)` | removes the tab; the terminal keeps running |
| `dt.workspace.move(tabs, space, { create, before, after, at, asked })` | moves tabs as one block in the given order; missing space refused without `create`; `asked` lets the person's own tabs move |
| `dt.workspace.renameTab(tab, name)` | renames one tab |
| `dt.workspace.renameSpace(space, to)` | renames a space showing none of the person's terminals |
| `dt.workspace.removeSpace(space)` | removes an empty space |
| `dt.workspace.syncNames()` | names each lane's tab after its terminal, other agents' too |
| `dt.workspace.organize({ prune })` | sorts lanes into spaces, then syncs names |
| `dt.workspace.undo()`, `dt.workspace.redo()`, `dt.workspace.history()` | that machine's change journal |

**Place**: `before` or `after` (spaces: a space's id or name; tabs: a tab id, address or name in the destination space) or `at` (index from 0; past the end = last). None = the end. `usage`: two of them, or a neighbour that is itself being moved. With a place, `move` also reorders tabs within their own space; without, a tab already in the space stays put. New space directly above `~`, filled:

```js
await dt.workspace.ensureSpace("works", { before: "~" });
await dt.workspace.move(["threads tool schema", "dori bot hackathon"], "works", { asked: "<their words>" });
await dt.workspace.moveSpace("works", { at: 0 });
```

**Protected tabs**: a tab showing the person's own terminal, or one the core no longer knows, is NEVER changed, but for the view of a pane you name. The exceptions need `asked` (the person's own words asking for that change; empty words are `usage`): `move` moves and reorders their tabs (never their terminals; hide, rename, show still refuse), and the pane calls that take it change panes there. The words are kept on the journal entry; `undo` and `redo` of an entry made with `asked` may change those tabs again. A tab whose terminal the core no longer knows still refuses.

**After a write**: terminals in the touched tabs get `space=`, `workspace=`, `where=` labels; labels no longer true are removed. The `-dori` space a lane was started with stays in `dori.space=`. Document written = `written: true`; if the journal or labels then fail, `notes` says what failed and what it means. **Read `notes`.**

**`syncNames`, `organize`** act on lanes in the unnamed space and in `Home`, `dori`, `*-dori` spaces; a space the person named is left alone.

- `organize` picks a lane's space from the first of: a name rule, the lane's own `workspace=`, `space=` or `dori.space=` label ending in `-dori`, the fallback. None: the lane stays, the report says so.
- Rules: `~/.config/doriterm/organize.json` (example `scripts/examples/organize.json`). Every rule's `space` and the `fallback` must be a `*-dori` name. A file breaking that, or not parsing: `usage` (code `config`), not "no rules".
- A pattern is a case-insensitive regex on the terminal's name. `prune` also removes the `Home`, `dori` or `*-dori` spaces this run emptied.
- Run `organize({ dryRun: true })` FIRST and read the plan.

```json
{ "rules": [{ "pattern": "doriterm", "space": "doriterm-dori" }], "fallback": "misc-dori" }
```

**Undo**:

- Replays the inverse of the last entry against the document as it is now. A step whose tab or space changed since, or that would touch the person's terminal, is left out and listed; one that only changed a pane's view, or was made with `asked`, is not. A pane moved or swapped between two tabs is one step. Every step left out: nothing written, the entry is still passed over (`notes` says so), so the change before it can be undone next.
- The journal (`~/.local/state/doriterm/journal.json`, last 50 changes per machine) is shared by every session here: read `history()` or run `undo({ dryRun: true })` first when another session may have changed the window.
- Kind `bug` (code `journal`): a journal file that does not parse (names the file; nothing overwrites it), a journal folder that cannot be read or written, a filesystem without hard links (the lock needs them).

### Panes

A tab holds a tree of panes: rows lay children side by side, columns stack them, each child has a share (`weight`). The SDK edits the tree with the app's own code (`scripts/src/vendor/doriterm-layout`, copied by `bun tools/vendor-layout.ts`), so its changes read as changes by hand. A pane = the terminal it shows (`t3`, `build/t3` on that machine's window) or its pane id. A tab id or name = that tab's only pane, and the whole tab in `equalize` and `setAxis`.

| Call | Does |
|---|---|
| `dt.workspace.split(pane, terminal, { side })` | halves the pane, shows `terminal` (shown nowhere yet) on `side`: `right` (default), `left`, `up`, `down` |
| `dt.workspace.resizePane(pane, share, { axis })` | gives the pane `share` (0 to 1) of its nearest row or column (`axis` picks one); the others keep their proportions |
| `dt.workspace.equalize(tab)` | shares every row and column of the tab evenly |
| `dt.workspace.setAxis(target, axis)` | lays out the tab's top split, or the split holding a pane, as `row` or `column`; any other axis, or a pane alone in its tab: `usage` |
| `dt.workspace.movePane(pane, beside, { side })` | moves a pane beside another, same tab or another; a tab left empty goes |
| `dt.workspace.swapPanes(a, b)` | swaps two panes, in one tab or across two |
| `dt.workspace.hidePane(pane)` | takes the pane out; its terminal keeps running |

Every pane call takes `{ on, dryRun, asked }`. `split` shows the person's terminal only with `asked`; `hidePane` NEVER hides their own pane.

```js
await dt.workspace.split("t3", "t8", { side: "down" }); // t8 under t3, half each
await dt.workspace.resizePane("t8", 0.3); // t8 takes 30% of that column
await dt.workspace.setAxis("api", "row"); // the whole tab side by side
```

`split` and `hidePane` are `dt.panes` calls for a terminal pane (below). `split` still refuses a terminal already shown: move it with `movePane`.

## Panes of any kind: dt.panes

A pane shows a terminal or a panel: file (`file`), image (`image`), PDF (`pdf`), diff (`diff`), web page (`browser`), a folder's Files (`files`), the Devices hub (`devices`), Sessions (`sessions`). `dt.panes` is the ONE surface for all. The per-kind calls (`dt.viewer.open/close/list`, `dt.browser.open`, `dt.devices.show/close`, `dt.git.show`, `dt.workspace.split/hidePane/focus`) are the same calls with the kind filled in: they place, reuse, journal and list panes the same way.

- `dt.panes.open({ kind, ...target, beside, side, space, asked, on, dryRun })` shows a target → the change plus `pane`, its address `<machine>/<tab>/<pane>`.
  - Target by kind: `terminal` (`terminal`); `path`, `from` (`file`, `image`, `pdf`, or `viewer`, which picks by extension as the app does); `folder`, `path`, `mode` (`diff`); `url` (`browser`); `folder`, `from` (`files`: the folder it lists, kept with the pane's own open folders, selection and filter; a pane already listing that folder on that machine is kept); nothing (`devices`, `sessions`).
  - `beside` (a pane address, pane id or the terminal it shows): splits that pane on `side` (default `right`). Without: its own tab in `space` (default the first; a window with none gets `Home`).
  - A pane already showing the target is kept, nothing written (the window's one diff pane shows the new file instead).
  - A terminal must be live. The person's own needs `asked`; so does splitting a tab that shows it.
- `dt.panes.split(pane, { kind, ...target, side, asked, on, dryRun })` = `open` beside `pane`; `kind` defaults to `terminal`.
- `dt.panes.close(pane, { asked, on, dryRun })` takes out a pane of any kind. A terminal keeps running; a tab left empty goes; the person's own terminal is never hidden.
- `dt.panes.focus(pane)` asks every device showing the window to move to `pane` (= `dt.workspace.focus`, below).
- `dt.panes.list({ on })` → every pane: `{ pane, kind, target, space, tab, props }`. `target` = the terminal, path, URL, diffed path or listed folder (`null` for Devices and Sessions). `props` = what the app keeps for it. An unknown mod: kind `other` with its `mod`.

CLI: `panes`. MCP: `panes_open`, `panes_split`, `panes_close`, `panes_focus`, `panes_list`.

```ts
const { pane } = await dt.panes.open({ kind: "browser", url: "http://localhost:5173", beside: "t3" });
await dt.panes.split(pane, { kind: "viewer", path: "~/site/README.md", side: "down" });
await dt.panes.list(); // [{ pane, kind: "terminal", target: "t3", ... }, { pane, kind: "browser", ... }, ...]
await dt.panes.close(pane);
```

## Devices hub

`dt.devices.show({ on, dryRun })` shows the Devices hub (every machine this window reaches and every phone or browser paired to it, each with its state) as a tab. A window that already has a Devices tab keeps it, writes nothing (the note says where it is). Otherwise a tab named `Devices` holding the `doriterm.devices` panel is added to the first space, or to a new `Home` space when there is none. `dt.devices.close({ on, dryRun })` takes the Devices pane out (no-op when none is open). Both are `dt.panes` calls with kind `devices`.

CLI: `devices show|close`. MCP: `devices_show`, `devices_close`.

## Sessions

What the Sessions pane does for terminals a restart stopped: hc `reason` `stopped_by_restart`, `server_stop`, `host_shutdown` or `holder_lost`. A program that exited or was killed stays out. Show the pane itself: `dt.panes.open({ kind: "sessions" })`.

- `dt.sessions.list({ on })` → `{ address, name, machine, folder, command, endedMs, rerun, protected, pane? }`. `rerun`: true for a shell given no script or command, or an agent (omo, claude, codex, opencode). `pane`: the pane that still shows it.
- `dt.sessions.restore(addresses, { dryRun, again, asked })` starts each again in its folder on its machine, in the pane its stopped terminal held, there and in this machine's window (one journal entry per window). A row with `rerun` re-runs its command. Anything else starts a shell and comes back as `typed`: the command for the person to run, NEVER sent. Result each: `{ stopped, address, placed, typed, error? }` (an address given twice counts once: match rows by `stopped`, not by position); one failure never stops or hides the rest. `error` with `address: null`: it did not start (`outcome_unknown`, `timeout`: it may have; list terminals first). `error` with an address: it runs, only its pane was not changed; NEVER restore it again. One caller starts it, once: the others get `address: null` and `error` code `already_restored`, which names the terminal that runs it, or says that another caller is starting it. That stays when the caller died or lost the reply: read `dt.terminals.list()`, and ONLY if nothing runs it, `again: true` starts it. A restore in the app is not seen. Dry run starts nothing (`address: null`).
- `dt.sessions.dismiss(addresses, { asked })` removes their records (`terminal.rm`): gone from Sessions on every device, no longer restorable or peekable.
- `dt.sessions.peek(address, { lines })` → `{ address, text }`, the last lines it printed (default 40).

The person's own needs `asked` in both: without it `restore` leaves that row out (`error`), and `dismiss` removes nothing. An address that is not a restart-stopped terminal: `missing`. CLI: `sessions`. MCP: `sessions_list`, `sessions_restore`, `sessions_dismiss`, `sessions_peek`.

## Command palette

`dt.palette.actions()` lists the desktop palette's actions: `{ id, label, instead? }`, the app's own ids (`pane.split:right`, `app.devices`, ...). `dt.palette.run(id, { pane, tab, space, name, path, url, folder, on, asked, dryRun })` runs one as the app would on the pane, tab or space in view, which an agent names (a `pane` address also names its window and tab):

- `tab.new`, `pane.split:right|down`: start a shell in `folder` and show it; refused, none is left running. Dry run of a shell-starting action: `usage`.
- `app.open_file` (`path`), `app.open_browser` (`url`), `app.open_files` (`folder`), `app.devices`, `app.sessions`: open those panes (beside `pane` when given).
- `pane.close`, `pane.equalize`, `tab.close`, `tab.rename`, `space.new`, `space.rename`: change the layout, all through the calls above.
- An action with `instead` is `unsupported`: either another call does it with both ends named (`dt.workspace.swapPanes(a, b)` for the swaps), or it changes only one device's own view (sidebar, text size, settings, the palette itself), which no document the app follows holds.

## File viewers

Doriterm draws a file as a pane: text (`doriterm.file`), image (`doriterm.image`) or PDF (`doriterm.pdf`), read on the file's machine through hc. A viewer is a block of the layout document: these calls are window writes like every `dt.workspace` call, and the app on every device follows.

- `dt.viewer.open(path, { on, as, from, beside, side, space, asked, dryRun })` shows `path` (absolute or under `~/`) → the change plus `pane`, the viewer's address `<machine>/<tab>/<pane>`.
  - `as`: `text`, `image`, `pdf` (default by extension, as the app decides). `from`: the machine holding the file when it is not the window's own (`on`).
  - `beside` (a pane address, pane id or the terminal it shows): splits that pane on `side` (default `right`). Without: its own tab, named after the file, in `space` (default the first).
  - A viewer already showing the same file is kept: nothing written, `pane` is that viewer's.
- `dt.viewer.list({ on })` → every open viewer: `{ pane, as, path, from?, space, tab, props }`; `props` = everything the app keeps for it (zoom, page, scroll, ...).
- `dt.viewer.close(pane, { asked, dryRun })` takes a viewer out; its tab goes too when it was the only pane. Refuses a pane of another kind (close any pane with `dt.panes.close`).

`open`, `list`, `close` are `dt.panes` calls for kinds `file`, `image`, `pdf`.

```ts
const { pane } = await dt.viewer.open("~/site/hero.png", { beside: "t3" });
await dt.viewer.list(); // [{ pane, as: "image", path: "~/site/hero.png", tab: "web", ... }]
await dt.viewer.close(pane);
```

What a person does inside a viewer is the viewer's props, followed on every device. Each call below is a window write, writes nothing when the viewer already shows that value, and refuses a control the viewer lacks with `unsupported`:

- `dt.viewer.state(pane)` → one viewer, as `list` does; `props` carry `zoom`, `rotate`, `page`.
- `dt.viewer.setZoom(pane, zoom)`: image, PDF. Factor 0.1 to 8 (1 = 100%), `"fit"` or `"actual"`.
- `dt.viewer.rotate(pane, to)`: image. 0, 90, 180 or 270 degrees clockwise.
- `dt.viewer.gotoPage(pane, page)`: PDF. Pages count from 1.
- `dt.viewer.gotoLine(pane, line)`: text. `scrollTo(pane, { line } | { x, y })`: a line in text, pixels in text or image. `wrap(pane, on)`: text.
- `dt.viewer.find(pane, query)`: text or PDF, case-insensitive. The viewer marks the matches; a text viewer moves to the first and the call returns `matches: [{ line, text }]`, read through hc on the file's machine. `""` clears.
- `dt.viewer.select(pane, { startLine, endLine } | null)`: text. Whole lines, kept with the pane for `copy`; `null` clears. The app does not mark them: to point a person at lines use `gotoLine` or `find`.
- `dt.viewer.copy(pane, range?)` → the selected text, or the lines given, read through hc on the file's machine (`""` when nothing is selected).

CLI: `viewer`. MCP: `viewer_open`, `viewer_list`, `viewer_close`, `viewer_state`, `viewer_set_zoom`, `viewer_rotate`, `viewer_goto_page`, `viewer_goto_line`, `viewer_scroll_to`, `viewer_wrap`, `viewer_find`, `viewer_select`, `viewer_copy`.

## Inspector and Files

Each space has an inspector column (Files, Changes, Worktrees). Its state lives in the `doriterm.ui` document beside the layout, per space: `{ open, tab, files: { folder, expanded, selected, filter } }`, Files paths relative to `folder`. These calls write that document (compare-and-set at the version read, every other field kept); the app on every device draws what it says. Every call takes `{ on, space }` (space by name or id; default the first) → the state after it, with `written`. Files calls also take `folder` (default: the space's folder).

- `dt.inspector.state()`, `dt.inspector.show({ tab })` (`files`, `changes`, `worktrees`), `dt.inspector.hide()`.
- `dt.files.expand(paths)`, `dt.files.collapse(paths)`, `dt.files.select(paths)`: paths absolute inside the folder or relative to it; outside it: `usage`.
- `dt.files.reveal(path)` opens the inspector on Files and every folder above `path`, and selects it.
- `dt.files.filter(query)` filters the tree; `""` clears.

```ts
await dt.files.reveal("/srv/site/src/app.ts", { space: "site" });
await dt.inspector.show({ space: "site", tab: "changes" });
```

The app reads `expanded` when a tree first draws; a tree already on screen follows later `expand`, `collapse` and `filter`. `dt.files.fetch` and `parseRef` (`sdk.md`) move file contents between machines: same `dt.files` name, different state. CLI: `inspector`, `files`. MCP: `inspector_*`, `files_*`.

## Changes: a file's diff

`dt.git.show(path, { on, space, folder, mode, beside, side, asked, dryRun })` does what picking a file in the Changes inspector does: the space's inspector opens on Changes with that file selected (`doriterm.ui`), and its diff shows in one `doriterm.changes` pane (never one beside the person's own terminal without `asked`: the file then gets a pane elsewhere; one in a tab of its own is taken, whoever opened it) `{ folder, path, mode }`; `mode`: `inline` (default) or `split`.

- A diff pane already in the window shows the new file (no second pane). Otherwise it splits `beside` or gets its own tab.
- `path`: relative to the work tree (default: the space's folder) or absolute inside it. Returns the change plus `pane` and the relative `path`. The pane write is journaled.
- The pane is `dt.panes` kind `diff`. Staging, discarding, committing, checking out, worktrees: the `box.git` writes (`sdk.md`, Machines).

CLI: `git show`. MCP: `git_show`.

## Who drives a panel

An agent holds a pane while it drives it, so the person and other agents see who does (`holds` in the same `doriterm.ui` document). `dt.browser.stream` and `dt.browser.connect` refuse another agent's held pane: `wrong_state`. A hold on `<machine>/<tab>/<pane>` lives in that machine's document under `local/<tab>/<pane>` (the key the app reads), whichever machine the call runs on; `holds({ on })` turns the keys back into `<on>/<tab>/<pane>`.

- `dt.panels.hold(pane)` holds `pane` as this agent (its hc terminal, `HC_TERMINAL_ID`). Another agent holds it: `held` (`wrong_state`). Already this agent's: no-op.
- `dt.panels.release(pane)` lets go: the person taking a pane back, or the agent finishing.
- `dt.panels.holds({ on })` → `{ pane, kind: "agent", terminal }` and `{ pane, kind: "human" }` holds.

`dt.workspace.focus(pane)` = `dt.panes.focus(pane)`: asks every device showing that window to move to `pane` (a pane address from `dt.panes.list()`) by writing `focus: { pane, at, by }` to the same document. A device moves only for a request newer than the last it saw, never on load. A device whose person typed or clicked in the last few seconds shows "<agent> opened <name>, Go" instead of moving: an agent NEVER takes the keyboard from someone typing. A pane not in the window: `missing`.

CLI: `panels holds|hold|release|focus`. MCP: `panels_*`.
