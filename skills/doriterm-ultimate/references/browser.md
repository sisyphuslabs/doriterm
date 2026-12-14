# Ports and browsers

`dt.browser.open(url, { on, beside, side, space, asked, dryRun })` opens an http or https page in a browser pane of
the window (a `doriterm.browser` block `{ url }`), as a link set to open in the browser pane does: beside a pane, or
in its own tab named by the page's host. A pane already showing that page is kept and nothing is written. Returns the
change with `pane`, the address to pass to `dt.browser.connect`. The write is journaled, so `dt.workspace.undo()`
takes it back. It is `dt.panes.open` with kind `browser`; close the pane with `dt.panes.close`. The CLI's
`browser open` and the MCP tool `browser_open` run the same call.

`dt.browser.zoom(pane, factor, { dryRun })` sets the page zoom of a browser pane (`props.zoom` on its block, 0.25 to
5, 1 is 100%): the desktop app shows the page at it on every device and keeps it as the page navigates. A pane that
is no browser pane, or a factor out of range, is `usage` before anything is written; the write is journaled like
`open`. The CLI's `browser zoom` and the MCP tool `browser_zoom` run the same call.


Two hc capabilities (cores that advertise `net` and `browser` in `hello.features`; an older core
there is `unsupported` with code `needs_hc`, and its hint names the update).

```js
const forward = await dt.net.forward(3000, { on: "build-box" })  // { id, url, port, close, closed }
const stream = await dt.net.connect(5432, { on: "build-box", onData: (bytes) => {} })
```

`url` is `http://127.0.0.1:<port>` here, serving build-box's localhost:3000 until `close()`, until
this process ends, or until the line to build-box is lost. Nothing is reachable until build-box's
owner lists the port in `forward_ports` in its own hc config.toml (else `wrong_state`, code
`not_allowed`, hint naming the key). `{ socket: true }` listens on a 0600 Unix socket instead
(`forward.socket`); `{ private: true }` refuses a 127.0.0.1 listener on a host marked
`shared_host` (code `shared_host`). A stream's `write(bytes)` resolves once hc gave credit for every byte;
`close()` ends it. Only loopback ports, never another host.

The browser pane runs on the pane's machine (hc `browser.*`, headless Chromium over its debugging
pipe, no port opened). Address it by the pane address `"<machine>/<tab>/<pane>"`:

```js
await dt.browser.host("build-box/tb3/p7", { url: "http://localhost:3000" })  // { id, pid, started }
const cdp = await dt.browser.stream("build-box/tb3/p7", { onData })          // NUL-terminated CDP
await dt.browser.share("build-box/tb3/p7")   // only its opener; until then others get not_shared
await dt.browser.list({ on: "build-box" }); await dt.browser.close("build-box/tb3/p7")
```

The omowright Page comes from omowright itself, built on `stream`:
`const page = await connectDoriterm({ pane: "build-box/tb3/p7" })` (the SDK loads no code by name).

Every client of one browser (the person's view, each agent) has its own CDP session and sees only
what it opened. `stream` (and so `connectDoriterm`) refuses a pane another agent holds (`wrong_state`, code
`held`) and wait while a person has the pane focused (`focusWaitMs`, default 5 minutes, then
`held`). Events: `browser` with `{ id, event, actor }` (`opened`, `closed`, `connected`,
`disconnected`, `navigated` with `url`, `focus` with `focused`); `actor` is the agent's terminal
or `{ kind: "client" }`.

### The desktop app's browser pane

A browser pane in the Doriterm desktop app is a page in the app itself (an Electron view in its own session), not hc's
browser. An agent drives it with omowright through `dt.browser.connect`:

```js
const { omowright } = await loadOmowright()            // the browser skill's loader, or: await import("omowright")
const page = await dt.browser.connect("local/tb3/p7", { omowright })   // an omowright Page on that pane
// use the Page as with any omowright engine: goto, snapshot, locator clicks and fills, screenshot
await dt.browser.release("local/tb3/p7")              // gives it back; the chip goes away
```

- **What happens.** `connect` checks the address is a `doriterm.browser` pane in that machine's layout. It writes a
  hold into the machine's `doriterm.ui` document, `holds["local/<tab>/<pane>"] = { kind: "agent", terminal, key, at }`,
  where `key` is the SHA-256 of a secret that never leaves this process. The desktop app showing the pane shows
  "<terminal> is driving this page" with **Take back**, then opens that pane's CDP on 127.0.0.1 and answers with
  `endpoint: { port, app }` in the hold. `connect` dials it, presents the secret, and hands the stream to omowright's
  `connectDoriterm`. Nothing goes through the relay.
- **What the agent can reach.** One target, that pane's page, under made-up ids. It cannot reach the app's own page,
  another pane, a new tab, cookie reads, file uploads or browser-level commands. Pages stay http(s). Navigate the
  Page to change pages; closing the page only ends the agent's own session.
- **Errors.** `missing` (no browser pane at that address), `held` (another agent holds it), `not_shown` (no desktop
  app answered within `answerMs`, default 30 s: the pane's tab must be shown in the desktop app; a browser tab cannot
  be driven), `taken_back` (the person took it back before the answer), and `not_reachable`. The app's endpoint is
  on the computer running the app, so an agent on another machine needs hc to carry that port, which herdr-core does
  not do yet (herdrdev/herdr-core#484). When the person presses Take back, the connection closes and the next omowright
  call fails. Connect again only if they agree.

