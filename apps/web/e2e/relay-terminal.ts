import { expect, type Locator, type Page, type WebSocketRoute } from "@playwright/test";
import { FAKE_RELAY } from "./capture-relay.ts";
import { pressNewTab } from "./fixtures.ts";
import { pairByLink, startHelperProgram } from "./helper-program.ts";
import { fakeSoftKeyboard, key } from "./phone-key-bar.ts";
import { dialAsPage, type RelayObserver, routeRelaySockets } from "./relay-route.ts";

/** A real doriface-host and hc core behind the private relay under wrangler dev (web-relay-host.ts). */
export interface RelayHost {
  readonly relayUrl: string;
  /** A fresh pairing link's fragment (`#h=...`): the host keeps one offer open at a time, so ask just before pairing. */
  readonly pairingFragment: () => Promise<string>;
  readonly stop: () => Promise<void>;
}

/**
 * Starts web-relay-host.ts. It needs a relay checkout (DORIFACE_RELAY_DIR): call it only from a spec skipped without
 * one. The host is the one of the checkout `repo`, this one's unless told otherwise, and runs with `env` added.
 */
export async function startRelayHost(
  options: { readonly repo?: string; readonly env?: Readonly<Record<string, string>> } = {},
): Promise<RelayHost> {
  const helper = await startHelperProgram("web-relay-host", options);
  return {
    relayUrl: (helper.ready as { readonly relayUrl: string }).relayUrl,
    pairingFragment: () => helper.ask("PAIR", "LINK "),
    async stop() {
      // The helper exits 0 only once its relayed host, hc core included, has stopped cleanly (#2061).
      expect(await helper.stop(60_000)).toBe(0);
    },
  };
}

/** A spec's handle on the relay client sockets `delayRelaySockets` carries: what reached them, and a way to drop them. */
export class RelayLink {
  #toPage = 0;
  #opened = 0;
  #refusing = false;
  readonly #live = new Map<WebSocketRoute, WebSocket>();

  /** Frames the relay has sent toward the page so far, counted as they arrive (each reaches the page later). */
  toPage(): number {
    return this.#toPage;
  }

  /** How many relay client sockets the page has opened. */
  opened(): number {
    return this.#opened;
  }

  /** While on, every relay client socket the page opens is closed at once, as when the network is gone. */
  refuse(on: boolean): void {
    this.#refusing = on;
  }

  /** @internal Called by delayRelaySockets. */
  refusing(): boolean {
    return this.#refusing;
  }

  /** Closes every relay client socket the page has open, on both sides, as a network blip does. */
  async drop(): Promise<void> {
    const live = [...this.#live];
    this.#live.clear();
    for (const [, relay] of live) relay.close();
    await Promise.all(live.map(([socket]) => socket.close({ code: 1011, reason: "relay blip" })));
  }

  /** @internal Called by delayRelaySockets. */
  carry(socket: WebSocketRoute, relay: WebSocket): void {
    this.#opened += 1;
    this.#live.set(socket, relay);
    socket.onClose(() => this.#live.delete(socket));
  }

  /** @internal Called by delayRelaySockets. */
  received(): void {
    this.#toPage += 1;
  }
}

/**
 * Carries the page's relay client sockets to `host` with a round trip added: every frame, both ways, is delivered
 * `rttMs / 2` (plus a uniform 0..`jitterMs`) after it was sent, and never before the frame sent ahead of it, so the
 * order is the relay's. The local relay's own round trip is under a millisecond (docs/architecture.md §5), so this is
 * what makes it slow. Registered after `routeRelaySockets`, it carries those sockets in its place (Playwright uses the
 * last route that matches); the pairing lookup stays with `routeRelaySockets`.
 */
export async function delayRelaySockets(
  page: Page,
  host: RelayHost,
  {
    rttMs,
    jitterMs = 0,
    link,
  }: { readonly rttMs: number; readonly jitterMs?: number; readonly link?: RelayLink | undefined },
): Promise<void> {
  const base = host.relayUrl.replace(/\/+$/, "");
  /**
   * One direction's queue: each delivery is due a half round trip after it was sent, and not before the last one. One
   * timer drains it in order: a timer per frame does not keep that order, since Node arms each against the loop's cached
   * clock, so a frame scheduled later in the same tick with a delay a millisecond shorter fires first, and the end-to-end
   * encrypted link refuses a reordered record.
   */
  const oneWay = (): ((deliver: () => void) => void) => {
    const queue: { readonly due: number; readonly deliver: () => void }[] = [];
    let lastDue = 0;
    let armed = false;
    const drain = (): void => {
      while (queue[0] !== undefined && queue[0].due <= Date.now()) queue.shift()?.deliver();
      armed = queue[0] !== undefined;
      if (queue[0] !== undefined) setTimeout(drain, Math.max(0, queue[0].due - Date.now()));
    };
    return (deliver) => {
      lastDue = Math.max(Date.now() + rttMs / 2 + Math.random() * jitterMs, lastDue);
      queue.push({ due: lastDue, deliver });
      if (!armed) {
        armed = true;
        setTimeout(drain, Math.max(0, lastDue - Date.now()));
      }
    };
  };
  // Any port: a session's second and third sockets dial the relay's other HTTPS ports (#1418).
  await page.routeWebSocket(new RegExp(`^${FAKE_RELAY.replaceAll(".", "\\.")}(:\\d+)?/v1/client/`), (socket) => {
    if (link?.refusing() === true) {
      void socket.close({ code: 1011, reason: "relay unreachable" });
      return;
    }
    const target = new URL(socket.url());
    const relay = dialAsPage(socket, `${base}${target.pathname}${target.search}`);
    link?.carry(socket, relay);
    const toRelay = oneWay();
    const toPage = oneWay();
    const early: (string | Uint8Array<ArrayBuffer>)[] = [];
    relay.addEventListener("open", () => {
      for (const frame of early.splice(0)) relay.send(frame);
    });
    socket.onMessage((message) => {
      const frame = typeof message === "string" ? message : Uint8Array.from(message);
      toRelay(() => {
        if (relay.readyState === WebSocket.OPEN) relay.send(frame);
        else if (relay.readyState === WebSocket.CONNECTING) early.push(frame);
      });
    });
    relay.addEventListener("message", (event: MessageEvent<string | ArrayBuffer>) => {
      const frame = typeof event.data === "string" ? event.data : Buffer.from(event.data);
      link?.received();
      toPage(() => socket.send(frame));
    });
    relay.addEventListener("close", (event) => {
      toPage(() => void socket.close({ code: event.code, reason: event.reason }));
    });
    socket.onClose(() => toRelay(() => relay.close()));
  });
}

/**
 * Pairs `page` with `host` by its link, as a person would, over a link with `rttMs` (and `jitterMs`) added, then opens a
 * terminal: the desktop tab strip's New tab, or on a phone the header's with its keyboard shown (as openPhoneTerminal
 * does). Call before the page has loaded anything.
 */
export async function pairAndOpenTerminal(
  page: Page,
  host: RelayHost,
  {
    phone,
    rttMs = 0,
    jitterMs = 0,
    link,
    observer,
  }: {
    readonly phone: boolean;
    readonly rttMs?: number;
    readonly jitterMs?: number;
    readonly link?: RelayLink;
    /** Sees and stops the page's sockets (relay-line.ts) in place of a delay. */
    readonly observer?: RelayObserver;
  },
): Promise<Locator> {
  if (phone) await fakeSoftKeyboard(page);
  // Pairing dials the link's relay; the workspace then dials the production one, as every release build does (#452).
  await routeRelaySockets(page, host.relayUrl, undefined, undefined, observer);
  if (observer === undefined) await delayRelaySockets(page, host, { rttMs, jitterMs, link });
  await pairByLink(page, await host.pairingFragment());
  const newTab = phone
    ? page.getByRole("banner").getByRole("button", { name: "New tab" })
    : page.getByRole("button", { name: "New tab", exact: true });
  // "+" opens the new-item menu since #548; pressNewTab picks its Terminal item (the phone header's starts one at once).
  await pressNewTab(newTab, { timeout: 60_000 });
  const terminal = page.locator("[data-terminal]").last();
  // Any shell's prompt: `$`, or `#` when the host runs as root (as in a container).
  await expect(terminal).toContainText(/[$#]/, { timeout: 30_000 });
  // A phone raises its keyboard only when the keys ask for it (#1375).
  if (phone) await key(page, "Show keyboard").click();
  return terminal;
}
