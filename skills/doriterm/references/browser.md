# Ports and browsers

## Browser panes of the window

- `dt.browser.open(url, { on, beside, side, space, asked, dryRun })` opens an http or https page in a browser pane (a `doriterm.browser` block `{ url }`), as a link set to open in the browser pane does: beside a pane, or in its own tab named by the page's host. A pane already showing that page is kept, nothing written. Returns the change plus `pane`, the address to pass to `dt.browser.connect`. It is `dt.panes.open` with kind `browser`; close with `dt.panes.close`.
- `dt.browser.zoom(pane, factor, { dryRun })` sets the pane's page zoom (`props.zoom` on its block; 0.25 to 5, 1 = 100%): the desktop app shows the page at it on every device and keeps it as the page navigates. Not a browser pane, or factor out of range: `usage` before anything is written.
- Both writes are journaled: `dt.workspace.undo()` takes them back. CLI: `browser open`, `browser zoom`. MCP: `browser_open`, `browser_zoom`.

## Ports and the hc browser

Two hc capabilities: cores advertising `net` and `browser` in `hello.features`. An older core: `unsupported` (code `needs_hc`), hint names the update.

```js
const forward = await dt.net.forward(3000, { on: "build-box" }); // { id, url, port, close, closed }
const stream = await dt.net.connect(5432, { on: "build-box", onData: (bytes) => {} });
```

- `url` is `http://127.0.0.1:<port>` here, serving build-box's localhost:3000 until `close()`, until this process ends, or until the line to build-box is lost.
- Nothing is reachable until build-box's owner lists the port in `forward_ports` in its own hc config.toml; else `wrong_state` (code `not_allowed`, hint names the key).
- `{ socket: true }` listens on a 0600 Unix socket instead (`forward.socket`). `{ private: true }` refuses a 127.0.0.1 listener on a host marked `shared_host` (code `shared_host`).
- A stream's `write(bytes)` resolves once hc gave credit for every byte; `close()` ends it.
- ONLY loopback ports, never another host.

The hc browser pane runs on the pane's machine (hc `browser.*`, headless Chromium over its debugging pipe, no port opened). Address it by the pane address `"<machine>/<tab>/<pane>"`:

```js
await dt.browser.host("build-box/tb3/p7", { url: "http://localhost:3000" }); // { id, pid, started }
const cdp = await dt.browser.stream("build-box/tb3/p7", { onData }); // NUL-terminated CDP
await dt.browser.share("build-box/tb3/p7"); // only its opener; until then others get not_shared
await dt.browser.list({ on: "build-box" });
await dt.browser.close("build-box/tb3/p7");
```

- The omowright Page comes from omowright itself, built on `stream`: `const page = await connectDoriterm({ pane: "build-box/tb3/p7" })` (the SDK loads no code by name).
- Every client of one browser (the person's view, each agent) has its own CDP session and sees only what it opened.
- `stream` (and so `connectDoriterm`) refuses a pane another agent holds (`wrong_state`, code `held`), and waits while a person has the pane focused (`focusWaitMs`, default 5 minutes, then `held`).
- Events: `browser` with `{ id, event, actor }`. `event`: `opened`, `closed`, `connected`, `disconnected`, `navigated` (with `url`), `focus` (with `focused`). `actor`: the agent's terminal or `{ kind: "client" }`.

## The desktop app's browser pane

A browser pane in the Doriterm desktop app is a page in the app itself (an Electron view in its own session), NOT hc's browser. An agent drives it with omowright through `dt.browser.connect`:

```js
const { omowright } = await loadOmowright(); // the browser skill's loader, or: await import("omowright")
const page = await dt.browser.connect("local/tb3/p7", { omowright }); // an omowright Page on that pane
// use the Page as with any omowright engine: goto, snapshot, locator clicks and fills, screenshot
await dt.browser.release("local/tb3/p7"); // gives it back; the chip goes away
```

- **What happens.** `connect` checks the address is a `doriterm.browser` pane in that machine's layout, then writes a hold into the machine's `doriterm.ui` document: `holds["local/<tab>/<pane>"] = { kind: "agent", terminal, key, at }`, `key` being the SHA-256 of a secret that never leaves this process. The desktop app showing the pane shows "<terminal> is driving this page" with **Take back**, opens that pane's CDP on 127.0.0.1 and answers with `endpoint: { port, app }` in the hold. `connect` dials it, presents the secret, hands the stream to omowright's `connectDoriterm`. Nothing goes through the relay.
- **Reach.** ONE target, that pane's page, under made-up ids. No access to the app's own page, another pane, a new tab, cookie reads, file uploads or browser-level commands. Pages stay http(s). Navigate the Page to change pages; closing the page only ends the agent's own session.
- **Errors.** `missing` (no browser pane at that address), `held` (another agent holds it), `not_shown` (no desktop app answered within `answerMs`, default 30 s: the pane's tab must be shown in the desktop app; a browser tab cannot be driven), `taken_back` (the person took it back before the answer), `not_reachable`.
- The app's endpoint is on the computer running the app: an agent on another machine needs hc to carry that port, which herdr-core does not do yet (herdrdev/herdr-core#484).
- When the person presses Take back, the connection closes and the next omowright call fails. Connect again ONLY if they agree.

### Handing the page to the person

For a sign-in, or a last press that pays or publishes: the person does it, not the agent.

```js
const given = await dt.browser.handOver("local/tb3/p7", "Sign in to the registry"); // { handover, next }
const back = await dt.browser.waitForReturn("local/tb3/p7", { handover: given.handover }); // { outcome, next }
if (back.outcome === "returned") await dt.browser.connect("local/tb3/p7", { omowright });
```

- **The reason** is one line of up to 200 characters, shown to the person as your words beside **Give back**. `not_shown` (`unreachable`): no desktop app showed it in 10 s (closed, the tab not shown, or older than this call), so the page was NOT handed over: tell the person yourself and stay off the page until they say they are done.
- **The page is loaded anew** for the person, always: a half-filled form is gone, so hand over before you fill one in. Sign-ins stay.
- **While the person has the page** no agent acts on it or reads it, and no browser pane of that window is open to any agent, since they share one session. Open connections are closed first; `connect` to any of them, and every window change that closes, moves or alters the page, is refused (`wrong_state`, code `with_person`), whatever `asked` says. In another pane: `dt.browser.waitForReturn(yourPane)`, then connect again. Only the person's **Give back** in the app ends it: not closing the pane, not a change of the layout, not a restart of the app.
- Only the agent that drives the pane hands it over (`not_driving`): `connect` first.
- **`outcome`**: `returned`; `cancelled` (the pane is gone and nothing was given back; every browser pane stays closed until the person presses **Give back**, which the app then shows above the window); `ended` (given back and used since, or another hand-over followed); `with_person` (`timeoutSeconds`, default 180, ran out: wait again, nothing is missed, also after a restart). In another pane, `not_shown` when no app answered: that is no return.
- **What the return tells**: only that the page is back, not its address or what was typed. After `connect` the agent sees the page as the person left it, so ask for a hand-over that ends on a page without secrets.
- Outside a terminal the agent is known by its process id, so another process cannot connect after the return: run it in an hc terminal.
- CLI: `browser hand-over --pane ... --reason ...`, `browser wait-for-return --pane ...`. MCP: `browser_handOver`, `browser_waitForReturn`.
