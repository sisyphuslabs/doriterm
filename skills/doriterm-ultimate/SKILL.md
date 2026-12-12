---
name: doriterm-ultimate
description: "Use for Doriterm and herdr-core (CLI hc): sub-agents, talking to or coordinating other agents, background tasks or servers, long-running commands, reading or controlling terminals, and commands or files on another machine; orchestrating several agents through to verified, cleaned-up results; installing the Doriterm host, pairing devices, mesh work (status, invite, join, enroll a machine that only has ssh, revoke) and relay status; and tidying the Doriterm window (show or hide terminals as tabs, move sessions or tabs between workspaces, rename or sync tab names, sort lanes into project-dori spaces, undo and redo). Load it before reaching for your own sub-agent tool, shell '&', nohup or tmux. Triggers: doriterm, doriface-host, hc, herdr-core, mesh, relay, workspace, tabs."
metadata:
  version: "unreleased"
---
Install: the Doriterm host installs this skill beside `doriterm` (Settings > Machines > Install, or
`doriface-host skill install`) into `~/.agents/skills/doriterm-ultimate`, and updates it with the app.
`metadata.version` above is the release that wrote this copy. A copy you change by hand, or one you
copied or linked here yourself, is never updated: the host leaves it as it is and the app says so.
Every path below is relative to this folder, and examples spell it out from `$HOME`; installed
elsewhere, replace that prefix with the folder you chose.

Doriterm shows the terminals and coding agents on your machines in one window. Two programs do
the work behind that window, and this skill's SDK drives both:

- `hc` (herdr-core) runs programs in terminals that stay alive, here and on other machines. It is
  not `herdr`, the older multiplexer, which has its own command and skill.
- `doriface-host` is the Doriterm host. It carries `hc` through the relay, holds this machine's
  place in the mesh, and pairs phones and browsers.

The window itself is the Doriterm app. It draws spaces and tabs from a layout document each
machine's core keeps, and the SDK edits that document.

## Start here: the SDK

Import it from a Bun TypeScript script or a `js` eval cell. Every call speaks JSON-RPC to the core
or host control socket; none starts `hc`, `doriface-host` or ssh.

```js
const { connect } = await import(`${process.env.HOME}/.agents/skills/doriterm-ultimate/scripts/sdk.ts`)
await using dt = connect()
// Name the machines (or pass a predicate): "remote" and "all" include people's own laptops.
const { fulfilled, rejected, skipped } = await dt.machines.fanout(["build", "gpu"], (box) => box.exec("uptime"))
const box = await dt.machines.get("build")   // "local" is this machine
```

`await using` closes the client and its event streams when the scope exits; remote jobs keep
running. A client shared across eval cells is a `const` that its owner closes with
`await dt.close()`. `on` picks the machine in every call that takes one.

| Asked to | Call |
|---|---|
| See what is where | `dt.machines.list()`, `dt.terminals.list()`, `dt.workspace.spaces()` |
| Probe machines (cores, load, memory, disk, containers, versions) | `dt.machines.fanout(names, (box) => box.stats())` |
| Run a command or touch files on a machine | `box.exec(command, { timeoutSeconds })`, `box.files.read / write / edit / list / delete` |
| Run anything that may outlive one exec (a build, a test run, a server, a wait) | `startJob(box, name, command)` from `scripts/examples/long-job.ts`, then `term.wait`; never under an exec, which ends everything it started when it closes |
| Read a terminal, or wait for it | `term.read(lines)`, `term.wait({ timeoutSeconds })`: one wait per tool call, because messages to you arrive only when the call ends |
| Send a task to an agent once, to the occupant you recorded | `term.send(text, { key: "<task>.<attempt>", expect: { name, pid } })` |
| Start an agent, or end one with its sub-agents | `box.spawn(command, { name, labels })`, `dt.agents.stop(address)` |
| See which agents wait on a person, and answer one | `dt.agents.waiting()`, `dt.agents.answer(row, "<option label>")`; read its row in `references/sdk.md` first: an answer wakes the session |
| Use a `doriterm://file/...` reference someone pasted | `dt.files.fetch(text)` returns `{ path }` on this machine |
| Open another machine's localhost here | `dt.net.forward(port, { on })` |
| Check the relay and the mesh | `dt.host.status()`, `dt.mesh.status()` |

## What to open

| You want to | Open |
|---|---|
| Know what a call takes, returns or throws: machines, files, terminals, events, the agent tree, errors, the CLI and MCP server | `references/sdk.md` |
| A remote task agents repeat: probe machines, run a long job and read its exit code, move files, read the end of a log, check a pid or a checkout, wait past a cell's budget, read service status, tear down with a receipt | `references/recipes.md`, before you write an ssh or shell one-liner |
| Change the window: spaces, tabs, panes, file viewers, the inspector, diffs, sessions a restart stopped, the palette, pane holds, undo | `references/window.md` |
| Drive a browser pane, or forward a port | `references/browser.md` |
| Start or click in a GUI app on another machine | `references/gui.md`, before the first launch |
| Keep a result after the caller is gone, mint a capability token, use an executor | `references/bunshin.md` |
| Install a host, add or remove a mesh machine, pair a device, fix a machine that does not show up | `references/mesh.md` |
| Start more than one agent, or one whose work outlives your turn | `references/orchestration.md` |
| A call needs omo, or an error hint says `this needs omo` | `references/omo.md` |

Three things only the `hc` binary does. `hc --skill` prints the manual of the installed release:
read it for hc behaviour these files do not cover, and where it sends window work to `herdr-app`,
use `references/window.md` instead. `hc update` moves a machine to the latest release and keeps its
terminals; on another machine, when asked, run it as `box.spawn("hc update")` and read
`hc --version` back. `hc attach <t>` is how a person takes a terminal over.

Without code, `scripts/cli.ts` serves the same calls as a command line and an MCP server
(`bun ~/.agents/skills/doriterm-ultimate/scripts/cli.ts --help`; `references/sdk.md`, "CLI and MCP
server"). The person's terminals stay refused there too.

## Rules that hold everywhere

- Every terminal row says who opened it (`opener`): `person` for one the Doriterm app opened for
  someone (the app names those `opened-*`), `agent` for one an agent or a program started. The SDK
  refuses to type into, interrupt, move, rename, hide, relabel or close one a person opened,
  finished or not; labels never change who opened it. The raw
  client `dt.hc` refuses the same, and refuses to stop or restart a core that hosts one
  (`protected`).
- A join link or a key never reaches your output or a command line. `dt.mesh.invite(file)`
  writes the link to a new 0600 file and returns its fingerprint, expiry and path. A pairing code
  from `doriface-host pair` expires in 10 minutes, so run it and show its code, link or QR as
  needed.
- `dt.mesh.revoke` and `dt.mesh.leave` sign records that cannot be taken back. Show the person
  what `dt.mesh.previewRevoke(member)` returns, get their yes, then pass that preview to
  `revoke`.
- Never stop or restart a core, a host or an app you did not start, unless the person asks.

## Agent sessions: thread tools first

The thread tools exist only inside omo (`references/omo.md` says why this skill recommends it and
when to offer it). In an omo session that has the eval thread tools (`thread_list`, `thread_create`, `thread_send`,
`thread_read`, `thread_close`), open, message and check other agent sessions with those, after
reading the device roster with `thread_list` and `all_scope`. The SDK is for programs, servers,
long commands, files and commands on other machines, and for a session step that a thread-tool
defect blocks; when you fall back for that reason, report the defect. The rules of
`references/orchestration.md` hold for thread sessions too; only the verbs differ.

## Running more than one agent

Before the first launch, read `references/orchestration.md` and work by it; every brief carries
its section 0 rules. Its three load-bearing rules:

1. **Record every session you open, and touch only those.** A terminal you did not start, or
   were not handed by name, is someone's live work: never prompt, rename or close it.
2. **Subscribe before you read.** Start `dt.events()` before you take the snapshot; a state read
   before a subscription misses whatever changed in between.
3. **One writer for each shared thing.** A PR, branch, file or Slack post has one session that
   changes it; a second one waits for an ordered handoff.

## Workspaces: `<project>-dori`

A lane, meaning an agent session the person may open and follow in the window, belongs to the
space named `<project>-dori` (`api-dori`, `doriterm-dori`). Short-lived
children and background programs get no space and no label. Take the project from the
repository's name (`sisyphuslabs/doriterm` is `doriterm-dori`), else from the ask link or the
brief, then get that space or create it on the machine the lane runs on:

```js
const { spaceForProject, laneLabels } = await import(`${process.env.HOME}/.agents/skills/doriterm-ultimate/scripts/sdk.ts`)
const machine = "local"                                                   // or a name from dt.machines.list()
const space = spaceForProject("doriterm")
await dt.workspace.ensureSpace(space, { on: machine })                     // get or create
const box = await dt.machines.get(machine)
const lane = await box.spawn("omo", { labels: laneLabels("doriterm", "my-lane", { task: "T-1", attempt: 1, state: "working" }) })
await dt.workspace.show(lane.address, space, { on: machine })              // show it as a tab there
```

The example starts omo because it reports its state to the app and stays steerable under hc
(`references/omo.md`); any agent the person prefers works the same way.

- The suffix is the ownership mark. A space without `-dori` is the person's; do not start
  work there, and do not fall back to whatever is focused or to the space of the last task.
- Get before create. An existing name is reused, so a second agent on the same project lands
  in the same space.
- A refusal is the answer. An unknown project, or two spaces sharing a name, stops the launch
  and is reported; it is never replaced by a default.
- Carry the name, never an id. Ids are renumbered when a server is rebuilt, so a remembered
  id aims at a dead or different space.
- Keep the task state current, because idle alone cannot tell waiting for a test from waiting
  for review from done, on the lane's handle: `term.label({ "dori.task-state": "awaiting-review" })` (or `working`,
  `verified`, `parked`), then `dt.workspace.syncNames()` shows the tab as
  `my-lane [awaiting-review]`.
