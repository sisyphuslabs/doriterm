import type { HcConnection } from "@doriface/client";
import { RelayCloseError } from "@doriface/relay-client";
import { afterEach, expect, jest, test } from "bun:test";
import type { OpenConnection } from "./open-connection.ts";
import { turns } from "./session-resume.test-support.ts";
import { DEFAULT_RELAY_URL, DEFAULT_SETTINGS } from "./settings.ts";
import { silentFrames } from "./silent-frames.test-support.ts";
import { KEY_LATE_MS } from "./input-answers.ts";
import { HeldInput } from "../terminal/held-input.ts";
import { UnprovenLinks } from "./wake.ts";

// store.ts builds the app's store from localStorage as it loads; bun has none, so an empty one stands in for that load.
Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => undefined } });
const { ConnectionStore } = await import("./store.ts");
const { BACKOFF_MS } = await import("./reconnect-delay.ts");
Reflect.deleteProperty(globalThis, "localStorage");

afterEach(() => jest.useRealTimers());
const SLOWEST_MS = BACKOFF_MS[BACKOFF_MS.length - 1] ?? 0;

const pass = async (ms: number): Promise<void> => {
  jest.advanceTimersByTime(ms);
  await turns();
};

/** A link that breaks as soon as it opens, until its next dial waits the longest. */
async function brokenOften() {
  jest.useFakeTimers();
  let dials = 0;
  let failing: (() => void) | null = null;
  let close: ((error?: Error) => void) | undefined;
  const store = new ConnectionStore(
    {
      ...DEFAULT_SETTINGS,
      mode: "relay",
      relayUrl: DEFAULT_RELAY_URL,
      hostId: "a".repeat(26),
      hostKey: "k".repeat(43),
    },
    (): Promise<OpenConnection> => {
      dials += 1;
      if (failing !== null) {
        failing();
        return Promise.reject(new RelayCloseError(1006, ""));
      }
      const connection = {
        ...silentFrames,
        hello: { core: { id: "c0re", name: "studio" } },
        onClose: (listener: (error?: Error) => void) => ((close = listener), () => undefined),
        close: () => undefined,
        call: () => Promise.resolve({ hidden_finished: 0, terminals: [] }),
      } as unknown as HcConnection;
      return Promise.resolve({ connection, path: "relay" });
    },
    () => undefined,
  );
  store.start();
  await turns();
  const breaks = async (): Promise<{ readonly stale: HcConnection; readonly waitMs: number }> => {
    close?.(new RelayCloseError(1006, ""));
    await turns();
    const { state } = store;
    if (state.phase !== "failed" || state.stale === null || state.retryInMs === null) throw new Error(state.phase);
    return { stale: state.stale, waitMs: state.retryInMs };
  };
  let broken = await breaks();
  while (broken.waitMs < SLOWEST_MS) {
    // oxlint-disable-next-line no-await-in-loop -- one break after another
    await pass(broken.waitMs);
    // oxlint-disable-next-line no-await-in-loop -- as above
    broken = await breaks();
  }
  return {
    store,
    stale: broken.stale,
    breaks,
    dials: () => dials,
    failWith: (meanwhile: () => void) => void (failing = meanwhile),
  };
}

/** A terminal on `connection`, which is down, and a person who types into it. */
function typeInto(connection: HcConnection): void {
  const held = new HeldInput(
    new UnprovenLinks(),
    () => connection,
    () => null,
  );
  held.send("x", "key");
}

test("typed into a workspace whose next dial comes late, it is dialed while the input is still kept (#5840)", async () => {
  const { store, stale, dials } = await brokenOften();
  const before = dials();
  await pass(1_000);
  typeInto(stale);
  const { state } = store;
  expect(state.phase === "failed" && (state.retryAt ?? 0) - Date.now()).toBeLessThanOrEqual(KEY_LATE_MS / 2);
  await pass(KEY_LATE_MS / 2);
  expect(dials()).toBe(before + 1);
  store.stop();
});

test("while the input waits the next break is dialed as soon, and after it the waits are as long as before", async () => {
  const { store, stale, breaks } = await brokenOften();
  typeInto(stale);
  await pass(KEY_LATE_MS / 2);
  const again = await breaks();
  typeInto(again.stale);
  const { state } = store;
  expect(state.phase === "failed" && state.retryInMs).toBe(KEY_LATE_MS / 2);
  await pass(KEY_LATE_MS / 2);
  expect((await breaks()).waitMs).toBe(SLOWEST_MS);
  store.stop();
});

test("typed while a dial is under way that then fails, the next dial comes while the input is still kept", async () => {
  const { store, stale, failWith } = await brokenOften();
  failWith(() => typeInto(stale));
  await pass(SLOWEST_MS);
  const { state } = store;
  expect(state.phase === "failed" && state.retryInMs).toBe(KEY_LATE_MS / 2);
  store.stop();
});

test("with nothing typed, or typed elsewhere, no dial comes sooner", async () => {
  const { store, dials } = await brokenOften();
  const before = dials();
  typeInto({ ...silentFrames } as unknown as HcConnection);
  await pass(SLOWEST_MS - 1);
  expect(dials()).toBe(before);
  await pass(1);
  expect(dials()).toBe(before + 1);
  store.stop();
});
