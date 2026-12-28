import { type ChildProcess, spawn } from "node:child_process";
import { relayWebSocketUrl } from "@doriface/crypto";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Page, WebSocketRoute } from "@playwright/test";
import { fromBase64Url } from "@doriface/relay-client";
import { FIRST_INCLUDED } from "../../../packages/relay-client/src/first-message.ts";
import { FAKE_RELAY } from "./capture-relay.ts";
import { E2E_WEB_PORT } from "./config.ts";

/**
 * A host across the network, reached the way a phone or laptop reaches one: through the relay, end to end encrypted.
 * fake-relay-host.ts runs it on a FakeRelay; `route` carries the page's relay sockets there.
 */
export interface FakeRelayHost {
  /** A fresh pairing link: each one pairs one device, once. */
  readonly pairingLink: () => Promise<string>;
  /** The same offer's typed code, from the same round trip, so a spec can prove the code path without a second offer. */
  readonly pairingOffer: () => Promise<{ readonly link: string; readonly code: string }>;
  /**
   * Starts a second machine and runs `doriface-host mesh join` there with `link`; resolves with its mesh name. `typeDigits` hears
   * the digits it shows, when the inviting host asks for them.
   */
  readonly join: (link: string, typeDigits?: (digits: string) => Promise<void>) => Promise<string>;
  readonly meshOffer: (auto?: boolean) => Promise<{ readonly link: string; readonly code: string }>;
  readonly memberIds: () => Promise<readonly string[]>;
  /** Renames this host's own mesh member, as `doriface-host mesh rename` does; its hc core keeps the name it had. */
  readonly renameSelf: (name: string) => Promise<void>;
  /**
   * The devices this host has paired, as `doriface-host devices list` reads them: the static public key each one
   * presented when it paired, and the name it gave. A reload that presents another key is another device.
   */
  readonly devices: () => Promise<readonly PairedDevice[]>;
  /** The pty's size the host's core holds for the terminal at `address`, as "rows cols" (core-size.ts's form). */
  readonly ptySize: (address: string) => Promise<string>;
  /** The permanent id of this host's own core, as the app lists the computer. */
  readonly coreId: () => Promise<string>;
  /** An invite whose host asks before it lets the device in, as `doriface-host pair` opens one in a terminal. */
  readonly askingLink: () => Promise<string>;
  /** The request that waits there; `code` is empty when the host keeps the digits to itself. */
  readonly pendingJoin: () => Promise<{ readonly nonce: string; readonly code: string; readonly name: string }>;
  readonly answerJoin: (nonce: string, code: string, approve: boolean) => Promise<void>;
  /** The host's LAN listener, the address a person sets as the Direct address (#446); empty unless `direct` was asked. */
  readonly directUrl: string;
  /**
   * Call before the page dials the relay: its `/v1/client/...` sockets go to the fake relay's client bridge; with `hostId`,
   * only the sockets to that host, so a page paired with two hosts reaches each on its own relay.
   */
  readonly route: (page: Page, observer?: RelayObserver, hostId?: string) => Promise<void>;
  readonly stop: () => Promise<void>;
}

/**
 * A spec's view of the page's relay sockets as they are routed: every binary message each way, and each socket as it
 * opens, with a way to drop it as a relay blip does (the page's end closes with `code`, the relay's end is closed).
 */
export interface RelayObserver {
  /** `socket` is the id `opened` gave the socket the message went out on. */
  readonly toRelay?: (bytes: number, socket: number) => void;
  readonly fromRelay?: (bytes: number, socket: number) => void;
  readonly opened?: (socket: {
    readonly drop: (code: number, reason: string) => void;
    /** From now on nothing passes either way, and nobody is told: a line that went silent. */
    readonly silence: () => void;
    /** Holds what passes either way until `goOn`: a line that stalls and loses nothing. */
    readonly pause: () => void;
    /** Holds only what comes from the host until `goOn`: input still arrives, and the page hears nothing of it. */
    readonly pauseAnswers: () => void;
    readonly goOn: () => void;
    /** This socket's id, in the order the page opened them, and the relay path it dialed. */
    readonly id: number;
    readonly path: string;
  }) => void;
}

/**
 * Dials `url` in the place of the page's `socket`, with what the page offered. A routed socket opens with the first name
 * it offered, whatever the relay says, so the page takes its first message for delivered: a relay that did not take it
 * with the dial gets it here, ahead of everything else (#1271).
 */
export function dialAsPage(socket: WebSocketRoute, url: string): WebSocket {
  const [included, , encoded] = socket.protocols();
  const message = encoded === undefined ? undefined : fromBase64Url(encoded);
  const relay = new WebSocket(url, socket.protocols());
  relay.binaryType = "arraybuffer";
  if (included === FIRST_INCLUDED && message !== undefined)
    relay.addEventListener("open", () => {
      if (relay.protocol !== FIRST_INCLUDED) relay.send(Uint8Array.from(message));
    });
  return relay;
}

/**
 * Carries the page's sockets on the production relay address (the only relay a release build dials, #389) to the relay
 * at `toRelay` instead, path and query kept. The e2e web server is a release build, so this is how a spec reaches a
 * test relay without the page knowing it is not the production one.
 */
export async function routeRelaySockets(
  page: Page,
  toRelay: string,
  pairUrl: string = toRelay,
  advertisedRelay?: string,
  observer: RelayObserver = {},
  hostId = "",
): Promise<void> {
  const base = toRelay.replace(/\/+$/, "");
  const addresses = advertisedRelay === undefined ? [FAKE_RELAY] : [FAKE_RELAY, relayWebSocketUrl(advertisedRelay)];
  // The code path is an HTTP lookup, not a socket: without this the page asks the production relay for a slot only the
  // test relay holds, and every typed code answers "no host is pairing with this code".
  const httpRelay = addresses
    .map((address) => address.replace(/^ws:/, "http:").replace(/^wss:/, "https:").replaceAll(".", "\\."))
    .join("|");
  await page.route(new RegExp(`^(?:${httpRelay})/v1/pair/`), async (route) => {
    const target = new URL(route.request().url());
    const answer = await fetch(`${pairUrl}${target.pathname}`);
    // The body is decoded here, so the upstream framing headers would describe bytes this is not: keep the type and let
    // the fulfilled response pay for its own length. A compressed lookup answer would otherwise ship a stale encoding.
    await route.fulfill({
      status: answer.status,
      headers: {
        "content-type": answer.headers.get("content-type") ?? "application/json",
        "access-control-allow-origin": "*",
      },
      body: await answer.text(),
    });
  });
  const relayPattern = addresses.map((address) => address.replaceAll(".", "\\.")).join("|");
  let sockets = 0;
  // Any port: a session's second and third sockets dial the relay's other HTTPS ports (#1418).
  await page.routeWebSocket(new RegExp(`^(?:${relayPattern})(:\\d+)?/v1/client/${hostId}`), (socket) => {
    const target = new URL(socket.url());
    const id = sockets++;
    const relay = dialAsPage(socket, `${base}${target.pathname}${target.search}`);
    const early: (string | Uint8Array<ArrayBuffer>)[] = [];
    let dropped = false;
    let silent = false;
    let held: (() => void)[] | null = null;
    let answersOnly = false;
    /** Delivers a frame now, or behind those the pause holds. */
    const pass = (deliver: () => void, fromHost = false): void => {
      if (held === null || (answersOnly && !fromHost)) deliver();
      else held.push(deliver);
    };
    relay.addEventListener("open", () => {
      for (const frame of early.splice(0)) relay.send(frame);
    });
    socket.onMessage((message) => {
      if (dropped || silent) return;
      const frame = typeof message === "string" ? message : Uint8Array.from(message);
      if (typeof frame !== "string") observer.toRelay?.(frame.byteLength, id);
      pass(() => {
        if (relay.readyState === WebSocket.OPEN) relay.send(frame);
        else early.push(frame);
      });
    });
    relay.addEventListener("message", (event: MessageEvent<string | ArrayBuffer>) => {
      if (dropped || silent) return;
      if (typeof event.data !== "string") observer.fromRelay?.(event.data.byteLength, id);
      const { data } = event;
      pass(() => socket.send(typeof data === "string" ? data : Buffer.from(data)), true);
    });
    relay.addEventListener("close", (event) => {
      if (!dropped) void socket.close({ code: event.code, reason: event.reason });
    });
    socket.onClose(() => relay.close());
    observer.opened?.({
      id,
      path: target.pathname,
      silence: () => {
        silent = true;
      },
      pause: () => {
        answersOnly = false;
        held ??= [];
      },
      pauseAnswers: () => {
        answersOnly = true;
        held ??= [];
      },
      goOn: () => {
        const waiting = held ?? [];
        held = null;
        for (const deliver of waiting) deliver();
      },
      drop: (code, reason) => {
        if (dropped) return;
        dropped = true;
        void socket.close({ code, reason });
        relay.close();
      },
    });
  });
}

/**
 * How long one startup stage may take before the start fails naming it (#502). Measured on a 40-core host before this
 * bound existed: the slowest stage is the added machine's `hc machine add`, 41-54 ms idle and 90-120 ms at load ~113,
 * and the whole start is 280-356 ms idle and 368-463 ms loaded. A stage that is merely slow therefore stays far inside
 * this, while a stage that is blocked fails in ten seconds naming itself instead of running out a hook's 60 s silently.
 */
export const STAGE_DEADLINE_MS = 10_000;

/** What arms a wait's deadline: `run` once `ms` have passed, unless the returned cancel runs first. */
export interface DeadlineClock {
  after(ms: number, run: () => void): () => void;
}

const realClock: DeadlineClock = {
  after(ms, run) {
    const timer = setTimeout(run, ms);
    return () => clearTimeout(timer);
  },
};

/** A startup whose lines this reads: `startFakeRelayHost` runs fake-relay-host.ts, and the whole file's contract is
 * the protocol its command prints. */
interface Startup {
  /**
   * Prints one `{"stage": <name>, "ms": <n>}` line per startup stage it finishes, then `{"bridge": <url>}` once clients
   * can be routed, then one `{"link": <url>}` per `link` line read on its stdin, until that stdin ends or it is stopped.
   */
  readonly command: readonly string[];
  readonly cwd: string;
  readonly stageDeadlineMs: number;
  /** The stage whose report starts the deadline's clock; without one it runs from the start of each wait. */
  readonly stageDeadlineFrom?: string;
  readonly clock: DeadlineClock;
  /**
   * The command also serves the LAN listener and prints `directUrl`: only the spec that sets a Direct address asks for
   * that listener and reads the address (#446).
   */
  readonly direct?: boolean;
}

type Line = Record<string, unknown>;

/** One entry of the host's paired-devices file, as much of it as a spec judges a reload by. */
export interface PairedDevice {
  /** base64url of the device's X25519 static public key: the key its Noise handshake presents. */
  readonly clientStaticPub: string;
  readonly name: string;
}

function isPairedDevice(value: unknown): value is PairedDevice {
  return isLine(value) && typeof value["clientStaticPub"] === "string" && typeof value["name"] === "string";
}

interface Waiter {
  readonly resolve: (line: Line) => void;
  readonly reject: (error: Error) => void;
}

function isLine(value: unknown): value is Line {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The driver's lines, with the stage it is in. A wait fails at once when the driver exits, so a start that died is
 * never waited out (#502), and it fails naming the stage when that stage outlasts `deadlineMs`, so a start that is
 * blocked says where instead of running out the hook's time. With `deadlineFrom`, a wait's deadline runs only once that
 * stage is reported, so the stage it lands in does not depend on how fast the host reached it (#692).
 */
function readProtocol(
  driver: ChildProcess,
  deadlineMs: number,
  deadlineFrom: string | undefined,
  clock: DeadlineClock,
): { readonly next: (what: string, waitMs?: number) => Promise<Line> } {
  const out = driver.stdout;
  if (out === null) throw new Error("the fake relay host has no stdout");
  const lines = createInterface({ input: out });
  const waiting: Waiter[] = [];
  const queued: Line[] = [];
  const done: string[] = [];
  let stage = "its first stage";
  let ended: Error | undefined;
  let clockRunning = deadlineFrom === undefined;
  const armWhenRunning: (() => void)[] = [];

  const where = (): string => `it is in ${stage}${done.length === 0 ? "" : ` (done: ${done.join(", ")})`}`;
  const fail = (error: Error): void => {
    ended ??= error;
    for (const waiter of waiting.splice(0)) waiter.reject(error);
  };

  void (async () => {
    for await (const line of lines) {
      if (!line.startsWith("{")) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(line);
      } catch {
        fail(new Error(`the fake relay host printed a line that is not its protocol: ${line.slice(0, 200)}`));
        return;
      }
      if (!isLine(parsed)) continue;
      const reported = parsed["stage"];
      if (typeof reported === "string") {
        done.push(`${reported} ${String(parsed["ms"] ?? 0)} ms`);
        stage = reported;
        if (reported === deadlineFrom && !clockRunning) {
          clockRunning = true;
          for (const arm of armWhenRunning.splice(0)) arm();
        }
        continue;
      }
      const waiter = waiting.shift();
      if (waiter === undefined) queued.push(parsed);
      else waiter.resolve(parsed);
    }
    // Its exit is a tick behind the end of its stdout: wait for the code, so the failure can carry it.
    await exited(driver, 1_000);
    fail(
      new Error(
        `the fake relay host exited (code ${String(driver.exitCode ?? driver.signalCode ?? "unknown")}) while ${where()}; see its stderr above`,
      ),
    );
  })();

  const next = (what: string, waitMs = deadlineMs): Promise<Line> =>
    new Promise<Line>((resolve, reject) => {
      let cancel: (() => void) | undefined;
      const waiter: Waiter = {
        resolve: (line) => {
          cancel?.();
          resolve(line);
        },
        reject: (error) => {
          cancel?.();
          reject(error);
        },
      };
      const arrived = queued.shift();
      if (arrived !== undefined) {
        waiter.resolve(arrived);
        return;
      }
      if (ended !== undefined) {
        waiter.reject(ended);
        return;
      }
      waiting.push(waiter);
      const arm = (): void => {
        if (!waiting.includes(waiter)) return;
        cancel = clock.after(waitMs, () => {
          const at = waiting.indexOf(waiter);
          if (at < 0) return;
          waiting.splice(at, 1);
          reject(
            new Error(
              `the fake relay host did not finish ${what} within ${waitMs} ms: ${where()}, and it printed no error`,
            ),
          );
        });
      };
      if (clockRunning) arm();
      else armWhenRunning.push(arm);
    });

  return { next };
}

/** Resolves when the driver has exited, or after `withinMs`: the web tsconfig types `ChildProcess` without events. */
function exited(driver: ChildProcess, withinMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    const deadline = Date.now() + withinMs;
    const tick = setInterval(() => {
      if (driver.exitCode === null && driver.signalCode === null && Date.now() < deadline) return;
      clearInterval(tick);
      resolve();
    }, 50);
  });
}

/** Starts a driver and waits for its bridge; a start that dies or blocks fails at once, naming the stage it reached. */
async function startDriver(options: Startup): Promise<FakeRelayHost> {
  const deadlineMs = options.stageDeadlineMs;
  const [program, ...args] = options.command;
  if (program === undefined) throw new Error("the fake relay host has no command to run");
  const driver = spawn(program, args, { cwd: options.cwd, stdio: ["pipe", "pipe", "inherit"] });
  const input = driver.stdin;
  if (input === null) throw new Error("the fake relay host has no stdin");
  const protocol = readProtocol(driver, deadlineMs, options.stageDeadlineFrom, options.clock);
  let stopping: Promise<void> | undefined;
  const stop = (): Promise<void> => {
    stopping ??= (async () => {
      if (driver.exitCode !== null || driver.signalCode !== null) return;
      try {
        input.end();
      } catch {
        // Its stdin is gone already, and the line reader holds the reason the start failed.
      }
      driver.kill("SIGTERM");
      await exited(driver, deadlineMs);
      if (driver.exitCode === null && driver.signalCode === null) driver.kill("SIGKILL");
    })();
    return stopping;
  };

  try {
    const first = await protocol.next("the bridge");
    const bridge = first["bridge"];
    const directUrl = first["directUrl"];
    const pairUrl = first["pairUrl"];
    const advertisedRelay = first["relayUrl"];
    if (typeof bridge !== "string") throw new Error("the fake relay host printed no bridge");
    if (typeof pairUrl !== "string") throw new Error("the fake relay host printed no pair lookup address");
    if (options.direct === true && (typeof directUrl !== "string" || directUrl === ""))
      throw new Error("the fake relay host printed no direct address");
    const readOffer = async (command = "link"): Promise<{ readonly link: string; readonly code: string }> => {
      input.write(`${command}\n`);
      const { link, code } = await protocol.next("a pairing link");
      if (typeof link !== "string" || typeof code !== "string")
        throw new Error("the fake relay host printed no pairing link or code");
      return { link, code };
    };
    return {
      directUrl: typeof directUrl === "string" ? directUrl : "",
      route: (page, observer, hostId) =>
        routeRelaySockets(
          page,
          bridge,
          pairUrl,
          typeof advertisedRelay === "string" ? advertisedRelay : undefined,
          observer,
          hostId,
        ),
      pairingOffer: readOffer,
      pairingLink: async () => (await readOffer()).link,
      askingLink: async () => (await readOffer("asking-link")).link,
      meshOffer: (auto = false) => readOffer(auto ? "mesh-link-auto" : "mesh-link"),
      async renameSelf(name: string) {
        input.write(`rename-self ${name}\n`);
        const { renamed } = await protocol.next("the host's own member renamed");
        if (renamed !== name) throw new Error(`the host did not rename its member to ${name}`);
      },
      async memberIds() {
        input.write("members\n");
        const { members } = await protocol.next("the host's current member identities");
        if (!Array.isArray(members) || !members.every((id: unknown): id is string => typeof id === "string")) {
          throw new Error("the host did not report its member identities");
        }
        return members;
      },
      async devices() {
        input.write("devices\n");
        const { devices } = await protocol.next("the host's paired devices");
        if (!Array.isArray(devices) || !devices.every(isPairedDevice)) {
          throw new Error("the host did not report its paired devices");
        }
        return devices;
      },
      async ptySize(address) {
        input.write(`size ${address}\n`);
        const { size } = await protocol.next("the terminal's pty size");
        if (typeof size !== "string") throw new Error("the fake relay host printed no pty size");
        return size;
      },
      async coreId() {
        input.write("core\n");
        const { core } = await protocol.next("the host's core id");
        if (typeof core !== "string" || core === "") throw new Error("the fake relay host printed no core id");
        return core;
      },
      async pendingJoin() {
        input.write("pending\n");
        const { pending } = await protocol.next("a pending browser join", 30_000);
        if (!isLine(pending) || typeof pending["nonce"] !== "string" || typeof pending["name"] !== "string") {
          throw new Error("the host did not publish a committed pending join");
        }
        return {
          nonce: pending["nonce"],
          code: typeof pending["code"] === "string" ? pending["code"] : "",
          name: pending["name"],
        };
      },
      async answerJoin(nonce, code, approve) {
        input.write(`answer ${JSON.stringify({ nonce, code, approve })}\n`);
        const { answered } = await protocol.next("a browser join decision");
        if (!isLine(answered) || answered["decided"] !== true) throw new Error("the host refused the compared code");
      },
      async join(link, typeDigits) {
        input.write(`join ${link}\n`);
        // A second core, a second host and a join through the relay: more than one startup stage's worth.
        const said = await protocol.next("a joined machine", 60_000);
        if (typeof said["digits"] === "string") await typeDigits?.(said["digits"]);
        const { joined } = said["digits"] === undefined ? said : await protocol.next("a joined machine", 60_000);
        if (typeof joined !== "string") throw new Error("the fake relay host printed no joined machine");
        return joined;
      },
      stop,
    };
  } catch (error) {
    // A start that failed stops its driver: a stalled or dead fake host would otherwise keep cores for the next spec.
    await stop();
    throw error;
  }
}

/**
 * `machine`: the host's core also has an added machine (the sidebar then lists machines with their state).
 * `direct`: the host also serves `/v1/e2ee` on a LAN listener, the address a Direct-address spec sets (#446); without it
 * no listener is started and `directUrl` is empty.
 * `stageDeadlineMs`: a shorter stage deadline, for a test that proves the bound without a blocked start running 10 s.
 * `stageDeadlineFrom`: the stage whose report starts that deadline, for a test that proves which stage a blocked start
 * names: the test then decides where the deadline lands, not the host's speed (#692).
 * `clock`: what runs those deadlines, for a test that proves when a wait's deadline is armed: on a clock the test moves,
 * that is decided by the test, not by how fast the host answers (#780).
 */
export function startFakeRelayHost(
  options: {
    readonly machine?: boolean;
    /** The host's core already runs one shell, named `existing`, before any device pairs. */
    readonly terminal?: boolean;
    /** Where the host writes its own log, for a spec that reads it. */
    readonly logFile?: string;
    readonly stageDeadlineMs?: number;
    /** Where the host's first space starts. A capture points this at a plain directory so no git state reaches the shot. */
    readonly cwd?: string;
    readonly stageDeadlineFrom?: string;
    readonly direct?: boolean;
    readonly clock?: DeadlineClock;
  } = {},
): Promise<FakeRelayHost> {
  return startDriver({
    clock: options.clock ?? realClock,
    ...(options.stageDeadlineFrom === undefined ? {} : { stageDeadlineFrom: options.stageDeadlineFrom }),
    direct: options.direct === true,
    command: [
      "bun",
      join(import.meta.dirname, "fake-relay-host.ts"),
      `http://127.0.0.1:${E2E_WEB_PORT}`,
      FAKE_RELAY,
      ...(options.machine === true ? ["--machine"] : []),
      ...(options.terminal === true ? ["--terminal"] : []),
      ...(options.direct === true ? ["--direct"] : []),
      ...(options.logFile === undefined ? [] : [`--log=${options.logFile}`]),
    ],
    cwd: options.cwd ?? join(import.meta.dirname, ".."),
    stageDeadlineMs: options.stageDeadlineMs ?? STAGE_DEADLINE_MS,
  });
}
