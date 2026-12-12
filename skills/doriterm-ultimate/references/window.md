# The Doriterm window

Every call here reads or writes the layout of one machine's window. `sdk.md` has the handles and
the errors.

## Workspaces

Each machine's core holds the layout document the Doriterm window draws: `value.spaces[]`, each
`{ id, name, folder, tabs[] }`, each tab a tree whose leaves name a terminal on that machine. In
the core the document is named `herdr-app`; that is a document name, not a program this skill
needs. An hc label does not move a tab; only this document does. Writes carry the document
version, so a write that loses a race replans on the newer one. The `herdr workspace`
store (ids like `w46`) is a different store and never the target.

Every call that changes the window takes `{ on, dryRun }` and returns `{ machine, label,
ops, notes, skipped, written }`; `spaces({ on })` returns the report in the table and
`history({ on })` returns the journal's two stacks, `{ done, undone }`. `machine` is the older
name for `on` and still works; the two naming different machines is `usage` (code
`conflicting_options`). A tab is a tab id, a
terminal address or a tab name. An address whose prefix is a machine on the roster (`build/t3`)
acts on that machine's window; targets on two machines in one call, or prefixed targets mixed
with unprefixed ones, are a `usage` error.
When `on` is named, a prefix that is not that machine is part of a tab name; when it is
not, a prefixed target (`build/t3`) that is also the name of a local tab is `ambiguous`. A
prefixed target is also `ambiguous` when `machine` is named and a tab there has the whole
prefixed text as its name, and any name two tabs share is `ambiguous`: use the tab id.

| Call | Does |
|---|---|
| `dt.workspace.spaces()` | spaces, tabs and their terminals; each terminal has `known`, `opener` (`person` or `agent`, who opened it; undefined when the core no longer knows it) and `protected` (true when a person opened it, and for one the core no longer knows) |
| `dt.workspace.ensureSpace(name, { folder, before, after, at })` | creates the space when absent, at that place; with a place, an existing space is moved there |
| `dt.workspace.open(folder, { on, name, dryRun })` | opens an absolute folder (a git worktree, say) as a space, as Doriterm's Worktrees tab does: when a space already shows it (its first terminal is in that folder, else its own folder is) nothing changes and the note names that space; else a shell starts there and a new space holds its tab, one journaled change |
| `dt.workspace.moveSpace(name, { before, after, at })` | moves a space; a place is required |
| `dt.workspace.show(terminal, space, { name, before, after, at })` | shows a terminal as a tab, once, at that place; the person's own is refused |
| `dt.workspace.hide(tab)` | removes the tab; the terminal keeps running |
| `dt.workspace.move(tabs, space, { create, before, after, at, asked })` | moves tabs as one block in the order given; a missing space is refused without `create`; `asked` lets the person's own tabs move |
| `dt.workspace.renameTab(tab, name)` | renames one tab |
| `dt.workspace.renameSpace(from, to)` | renames a space that shows none of the person's terminals |
| `dt.workspace.removeSpace(name)` | removes an empty space |
| `dt.workspace.syncNames()` | names each lane's tab after its terminal |
| `dt.workspace.organize({ prune })` | sorts lanes into spaces, then syncs names |
| `dt.workspace.undo()`, `dt.workspace.redo()`, `dt.workspace.history()` | the change journal for that machine |

A place is one of `before` or `after` (a space name for spaces; a tab id, address or name in the
destination space for tabs) or `at` (an index from 0; past the end means last). None means the
end, and two of them, or a neighbour that is itself being moved, is a `usage` error. With a place,
`move` also reorders tabs within their own space; without one, a tab already in the space stays
where it is. Put a new space directly above `~` and fill it:

```js
await dt.workspace.ensureSpace("works", { before: "~" })
await dt.workspace.move(["threads tool schema", "dori bot hackathon"], "works", { asked: "<their words>" })
await dt.workspace.moveSpace("works", { at: 0 })
```

A tab that shows the person's own terminal, or one the core no longer knows, is never changed,
with one exception: `move` with `asked`, the person's own words asking for that move, moves and
reorders their tabs (never their terminals; hide, rename and show still refuse). Pass only words
the person said in this session. The words are kept on the journal entry, and `undo` and `redo` of
that entry may move those tabs again. A tab whose terminal the core no longer knows still refuses.
After a write, the terminals in the touched tabs get `space=`, `workspace=` and `where=` labels,
and labels that stopped being true are removed. Once the document is written, the call reports
`written: true`; if the journal or the labels then fail, `notes` says what failed and what it
means, so read `notes`.

`syncNames` and `organize` act on lanes in the unnamed space and in `Home`, `dori` and `*-dori`
spaces; a space the person named is left alone. `organize` picks a lane's space from the first of: a name
rule, the lane's own `workspace=` or `space=` label ending in `-dori`, the fallback. With none,
the lane stays and the report says so. Rules live in `~/.config/doriterm-ultimate/organize.json`
(example: `scripts/examples/organize.json`). Every rule's `space` and the `fallback` must be a
`*-dori` name; a file that breaks that, or does not parse, is `usage` (code `config`), not "no
rules":

```json
{ "rules": [{ "pattern": "doriterm", "space": "doriterm-dori" }], "fallback": "misc-dori" }
```

A pattern is a case-insensitive regex on the terminal's name. `prune` also removes the `Home`,
`dori` or `*-dori` spaces this run emptied. Run `organize({ dryRun: true })` first and read the
plan.

One call is one journal entry. Undo replays the inverse of the last entry against the document as
it is now; a step whose tab or space changed since, or that would touch the person's terminal, is
left out and listed. When every step is left out, nothing is written and the entry is still
passed over (`notes` says so), so the change before it can be undone next. The journal (`~/.local/state/doriterm-ultimate/journal.json`, last 50 changes
per machine) is shared by every session here, so read `history()` or run `undo({ dryRun: true })`
first when another session may have changed the window. A journal file that does not parse is
kind `bug` (code `journal`) and names the file; nothing overwrites it. So is a journal folder that cannot
be read or written, or a filesystem without hard links (the lock needs them).

### Panes

A tab holds a tree of panes: rows lay their children side by side, columns stack them, and each
child has a share (`weight`). The SDK edits that tree with the Doriterm app's own code
(`scripts/src/vendor/doriterm-layout`, copied by `bun tools/vendor-layout.ts`), so a tab it changes
reads as one changed by hand. A pane is the terminal it shows (`t3`, `build/t3` on that machine's
window) or its pane id; a tab id or name stands for a tab's only pane, and for the whole tab in
`equalize` and `setAxis`.

| Call | Does |
|---|---|
| `dt.workspace.split(pane, terminal, { side })` | halves the pane and shows `terminal` (shown nowhere yet) on `side`: `right` (default), `left`, `up`, `down` |
| `dt.workspace.resizePane(pane, share, { axis })` | gives the pane `share` (0 to 1) of its nearest row or column (`axis` picks one); the others keep their proportions |
| `dt.workspace.equalize(tab)` | shares every row and column of the tab evenly |
| `dt.workspace.setAxis(target, axis)` | lays out the tab's top split, or the split holding a pane, as a `row` or a `column`; any other axis, or a pane alone in its tab, is `usage` |
| `dt.workspace.movePane(pane, beside, { side })` | moves a pane beside another, in its tab or another; a tab left empty goes |
| `dt.workspace.swapPanes(a, b)` | trades two panes' places, in one tab or across two |
| `dt.workspace.hidePane(pane)` | takes the pane out; its terminal keeps running |

Every pane call takes `{ on, dryRun, asked }`, is one journal entry, and comes back with
`undo`. A tab that shows the person's own terminal changes only with `asked`; `split` shows their
terminal only with it too, and `hidePane` never hides their own pane.

```js
await dt.workspace.split("t3", "t8", { side: "down" })   // t8 under t3, half each
await dt.workspace.resizePane("t8", 0.3)                 // t8 takes 30% of that column
await dt.workspace.setAxis("api", "row")                 // the whole tab side by side
```

`split` and `hidePane` are `dt.panes` calls for a terminal pane (below); `split` keeps its refusal of a terminal that
is already shown (move it with `movePane`).

## Panes of any kind: dt.panes

A pane shows a terminal or a panel: a file (`file`), image (`image`), PDF (`pdf`), a diff (`diff`), a web page
(`browser`), a folder's Files (`files`), the Devices hub (`devices`) or Sessions (`sessions`). `dt.panes` is the one surface for all of them; the
per-kind calls (`dt.viewer.open/close/list`, `dt.browser.open`, `dt.devices.show/close`, `dt.git.show`,
`dt.workspace.split/hidePane/focus`) are the same calls with their kind filled in, so they place, reuse, journal and
list panes the same way.

- `dt.panes.open({ kind, ...target, beside, side, space, asked, on, dryRun })` shows a target and returns the change
  with `pane`, its address `<machine>/<tab>/<pane>`. The target is `terminal` (kind `terminal`), `path` and `from`
  (`file`, `image`, `pdf`, or `viewer`, which picks one by the extension as the app does), `folder`, `path` and `mode`
  (`diff`), `url` (`browser`), `folder` and `from` (`files`: the folder it lists, kept with the pane's own open folders, selection and filter; a pane already listing that folder on that machine is kept), or nothing (`devices`, `sessions`). With `beside` (a pane address, pane id or the
  terminal it shows) the pane splits that pane on `side` (default `right`); without it the pane gets a tab of its own
  in `space` (default: the first; a window with none gets `Home`). A pane already showing the target is kept and
  nothing is written (the window's one diff pane shows the new file instead). A terminal must be live; the person's
  own needs `asked`, as does splitting a tab that shows it.
- `dt.panes.split(pane, { kind, ...target, side, asked, on, dryRun })` is `open` beside `pane`; `kind` defaults to
  `terminal`.
- `dt.panes.close(pane, { asked, on, dryRun })` takes a pane of any kind out; a terminal keeps running, a tab left
  empty goes, and the person's own terminal is never hidden.
- `dt.panes.focus(pane)` asks every device showing the window to move to `pane` (as `dt.workspace.focus` below).
- `dt.panes.list({ on })` returns every pane of the window: `{ pane, kind, target, space, tab, props }`, `target` being
  the terminal, path, URL, diffed path or listed folder (`null` for Devices and Sessions) and `props` what the app keeps for it. A
  mod this SDK does not know is listed as kind `other` with its `mod`.

Every write is one journal entry, so `dt.workspace.undo()` takes it back. The CLI's `panes` commands and the MCP tools
`panes_open`, `panes_split`, `panes_close`, `panes_focus` and `panes_list` run the same calls.

```ts
const { pane } = await dt.panes.open({ kind: "browser", url: "http://localhost:5173", beside: "t3" })
await dt.panes.split(pane, { kind: "viewer", path: "~/site/README.md", side: "down" })
await dt.panes.list()      // [{ pane, kind: "terminal", target: "t3", ... }, { pane, kind: "browser", ... }, ...]
await dt.panes.close(pane)
```

## Devices hub

`dt.devices.show({ on, dryRun })` shows Doriterm's Devices hub (every machine this window reaches and every phone or
browser paired to it, each with its state) as a tab of the window. A window that already has a Devices tab keeps it
and the call writes nothing (its note says where it is); otherwise a tab named `Devices` holding the `doriterm.devices` panel is
added to the first space, or to a new `Home` space when there is none. The write goes through the workspace journal, so
`dt.workspace.undo()` takes it back. `dt.devices.close({ on, dryRun })` takes the Devices pane out again (nothing to do
when none is open). Both are `dt.panes` calls with kind `devices`. The CLI's `devices show|close` and the MCP tools
`devices_show` and `devices_close` run the same calls.

## Sessions

What the Sessions pane does for terminals a restart stopped (hc's `reason` `stopped_by_restart`, `server_stop`,
`host_shutdown` or `holder_lost`; a program that exited or was killed stays out). Show the pane itself with
`dt.panes.open({ kind: "sessions" })`.

- `dt.sessions.list({ on })` returns `{ address, name, machine, folder, command, endedMs, rerun, pane? }`: `rerun` is
  true for a shell or an agent (omo, claude, codex, opencode), and `pane` is the pane that still shows it.
- `dt.sessions.restore(addresses, { dryRun })` starts each again in its folder on its machine and puts it in the pane
  its stopped terminal held (one journal entry each, so `dt.workspace.undo()` takes the pane back). A shell or an
  agent re-runs its command; anything else starts a shell and comes back as `typed`, the command for the person to
  run, never sent. Each result is `{ stopped, address, placed, typed }`; a dry run starts nothing (`address: null`).
- `dt.sessions.dismiss(addresses)` removes their records (`terminal.rm`): they leave Sessions on every device and can
  no longer be restored or peeked at.
- `dt.sessions.peek(address, { lines })` returns `{ address, text }`, the last lines it printed (default 40).

An address that is not a terminal a restart stopped is `missing`. The CLI's `sessions` commands and the MCP tools
`sessions_list`, `sessions_restore`, `sessions_dismiss` and `sessions_peek` run the same calls.

## Command palette

`dt.palette.actions()` lists the actions the desktop palette offers (`{ id, label, instead? }`, the app's own ids such
as `pane.split:right` or `app.devices`). `dt.palette.run(id, { pane, tab, space, name, path, url, folder, on, asked,
dryRun })` runs one as the app would on the pane, tab or space in view, which an agent names: `tab.new` and
`pane.split:right|down` start a shell in `folder` and show it, `app.open_file` (`path`), `app.open_browser` (`url`),
`app.devices` and `app.sessions` open those panes (beside `pane` when given), `pane.close`, `pane.equalize`,
`tab.close`, `tab.rename`, `space.new` and `space.rename` change the layout, all through the calls above. An action
with `instead` is `unsupported`: either another call does it with both ends named (`dt.workspace.swapPanes(a, b)` for
the swaps), or it changes only one device's own view (sidebar, text size, settings, the palette itself), which no
document the app follows holds. A dry run of an action that starts a shell is `usage`.

## File viewers

Doriterm draws a file as a pane of the window: text (`doriterm.file`), image (`doriterm.image`) or PDF (`doriterm.pdf`),
read on the file's machine through hc. A viewer is a block of the layout document, so these calls are window writes
like every `dt.workspace` call: journaled, and `dt.workspace.undo()` takes them back. The app on every device follows.

- `dt.viewer.open(path, { on, as, from, beside, side, space, asked, dryRun })` shows `path` (absolute or under `~/`) and
  returns the change with `pane`, the viewer's address `<machine>/<tab>/<pane>`. `as` is `text`, `image` or `pdf`
  (default: by extension, as the app decides). `from` is the machine that holds the file when it is not the window's
  own (`on`). With `beside` (a pane address, pane id or the terminal it shows) the viewer splits that pane on `side`
  (default `right`); a tab that shows the person's own terminal needs `asked`. Without it the viewer gets its own tab,
  named after the file, in `space` (default: the first space). A viewer already showing the same file is kept: nothing
  is written and `pane` is that viewer's.
- `dt.viewer.list({ on })` returns every open viewer: `{ pane, as, path, from?, space, tab, props }`, where `props`
  is everything the app keeps for it (zoom, page, scroll, ...).
- `dt.viewer.close(pane, { asked, dryRun })` takes a viewer out; its tab goes with it when it was the only pane. It
  refuses a pane of another kind (close any pane with `dt.panes.close`).

`open`, `list` and `close` are `dt.panes` calls for kinds `file`, `image` and `pdf`.

```ts
const { pane } = await dt.viewer.open("~/site/hero.png", { beside: "t3" })
await dt.viewer.list()               // [{ pane, as: "image", path: "~/site/hero.png", tab: "web", ... }]
await dt.viewer.close(pane)
```

What a person does inside a viewer is the viewer's props, which the app follows on every device; each call below is
a window write (undo takes it back), writes nothing when the viewer already shows that value, and refuses a control the
viewer has not with `unsupported`:

- `dt.viewer.state(pane)` returns one viewer as `list` does; its `props` carry `zoom`, `rotate`, `page`.
- `dt.viewer.setZoom(pane, zoom)`: image and PDF; a factor from 0.1 to 8 (1 is 100%), `"fit"` or `"actual"`.
- `dt.viewer.rotate(pane, to)`: image; 0, 90, 180 or 270 degrees clockwise.
- `dt.viewer.gotoPage(pane, page)`: PDF; pages count from 1.
- `dt.viewer.gotoLine(pane, line)`: text; `scrollTo(pane, { line } | { x, y })` (a line in text, pixels in text or
  image); `wrap(pane, on)`: text.
- `dt.viewer.find(pane, query)`: text or PDF, ignoring case. The viewer marks the matches; a text viewer moves to the
  first and the call returns `matches: [{ line, text }]`, read through hc on the file's machine. `""` clears it.
- `dt.viewer.select(pane, { startLine, endLine } | null)`: text; whole lines, kept as the `selection` prop the viewer
  marks (`null` clears it). `dt.viewer.copy(pane, range?)` returns the selected text, or the lines given, read through
  hc on the file's machine (`""` when nothing is selected).

The CLI's `viewer` commands and the MCP tools `viewer_open`, `viewer_list`, `viewer_close`, `viewer_state`,
`viewer_set_zoom`, `viewer_rotate`, `viewer_goto_page`, `viewer_goto_line`, `viewer_scroll_to`, `viewer_wrap` and
`viewer_find`, `viewer_select` and `viewer_copy` run the same calls.

## Inspector and Files

Each space has an inspector column (Files, Changes, Worktrees). Doriterm keeps its state in the `doriterm.ui` document
beside the layout, per space: `{ open, tab, files: { folder, expanded, selected, filter } }`, with Files paths relative
to `folder`. These calls write that document (compare-and-set at the version read, every other field kept), and the app
on every device draws what it says. Every call takes `{ on, space }` (a space by name or id; default the first) and
returns the state after it with `written`; the Files calls also take `folder` (default: the space's folder).

- `dt.inspector.state()`, `dt.inspector.show({ tab })` (`files`, `changes` or `worktrees`), `dt.inspector.hide()`.
- `dt.files.expand(paths)`, `dt.files.collapse(paths)`, `dt.files.select(paths)`: paths absolute inside the folder or
  relative to it; a path outside it is a `usage` error.
- `dt.files.reveal(path)` opens the inspector on Files, every folder above `path`, and selects it.
- `dt.files.filter(query)` filters the tree; `""` clears it.

```ts
await dt.files.reveal("/srv/site/src/app.ts", { space: "site" })
await dt.inspector.show({ space: "site", tab: "changes" })
```

The app reads `expanded` when a tree first draws; a tree already on screen follows later `expand`, `collapse` and
`filter` once the app's Files observer lands (sisyphuslabs/doriterm-ultimate#82). The CLI's `inspector` and `files`
commands and the MCP tools `inspector_*` and `files_*` run the same calls. `dt.files.fetch` and `parseRef`
(`sdk.md`) move file contents between machines; they share the `dt.files` name, not this state.

## Changes: a file's diff

`dt.git.show(path, { on, space, folder, mode, beside, side, asked, dryRun })` does what picking a file in the Changes
inspector does: the space's inspector opens on Changes with that file selected (`doriterm.ui`), and its diff shows in
one `doriterm.changes` pane, `{ folder, path, mode }`, `mode` `inline` (default) or `split`. A diff pane already in the
window shows the new file instead of a second one opening; otherwise it splits `beside` or gets its own tab. `path` is
relative to the work tree (default: the space's folder) or absolute inside it. Returns the change with `pane` and the
relative `path`; the pane write is journaled, so `dt.workspace.undo()` takes it back. The CLI's `git show` and the MCP
tool `git_show` run the same call. The pane is `dt.panes` kind `diff`; staging, discarding, committing, checking out
and worktrees are the `box.git` writes (`sdk.md`, Machines).

## Who drives a panel

An agent holds a pane while it drives it, so the person and other agents can see who does (`holds` in the same
`doriterm.ui` document); `dt.browser.stream` and `dt.browser.connect` refuse another agent's held pane with `wrong_state`.
A hold on `<machine>/<tab>/<pane>` lives in that machine's document under `local/<tab>/<pane>`, the key the app reads,
whichever machine the call runs on; `holds({ on })` turns the keys back into `<on>/<tab>/<pane>`.

- `dt.panels.hold(pane)` holds `pane` as this agent (its hc terminal, `HC_TERMINAL_ID`); refused with `held`
  (`wrong_state`) while another agent holds it, and a no-op when this agent already does.
- `dt.panels.release(pane)` lets it go: the person taking a pane back, or the agent finishing with it.
- `dt.panels.holds({ on })` lists `{ pane, kind: "agent", terminal }` and `{ pane, kind: "human" }` holds.

`dt.workspace.focus(pane)`, the same call as `dt.panes.focus(pane)`, asks every device showing that window to move to
`pane` (a pane address from `dt.panes.list()`): it writes `focus: { pane, at, by }` to the same document. A device
moves only for a request newer than the one it last saw, never on load, and a device whose person typed or clicked in
the last few seconds shows "<agent> opened <name>, Go" instead of moving, so an agent never takes the keyboard from
someone typing. A pane that is not in the window is `missing`.

The CLI's `panels holds|hold|release|focus` and the MCP tools `panels_*` run the same calls.

