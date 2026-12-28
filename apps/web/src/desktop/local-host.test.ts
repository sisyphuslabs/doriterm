import { describe, expect, test } from "bun:test";
import { DEFAULT_SETTINGS, type ConnectionSettings } from "../connection/settings.ts";
import {
  closeDesktopWindow,
  desktopBackgroundSetting,
  desktopBridge,
  desktopHcChooser,
  desktopHcInstaller,
  HostStartError,
  type HostStartFailure,
  onDesktopNavigate,
  setDesktopBackground,
} from "./bridge.ts";
import { hostIdOf } from "../pair/fragment.ts";
import {
  bootConnection,
  type PairRunningHost,
  pairRunningHost,
  startFailure,
  answerForThisApp,
  startThisComputer,
} from "./local-host.ts";

const noop = (): void => undefined;

function target(settings: ConnectionSettings) {
  const calls: string[] = [];
  const failures: HostStartFailure[] = [];
  const state = {
    settings,
    hostStartFailed(failure: HostStartFailure) {
      failures.push(failure);
      calls.push("hostStartFailed");
    },
    update(next: ConnectionSettings) {
      state.settings = next;
      calls.push("update");
    },
    start() {
      calls.push("start");
    },
    restoring() {
      calls.push("restoring");
    },
    pair(next: ConnectionSettings) {
      state.settings = next;
      calls.push("pair");
    },
  };
  return { state, calls, failures };
}

const bridge = (url: string) => ({ startLocalHost: async () => ({ url, token: "t0k" }) });

/** A shell that can start this computer's own host for an app paired with it. */
const pairedShell = (
  startOwnHost: (hostIds: readonly string[]) => Promise<{ url: string; token: string; hostId: string } | null>,
) => ({
  ...bridge("ws://127.0.0.1:1/v1/hc"),
  startOwnHost,
});

describe("desktop local host", () => {
  test("Use this computer saves loopback settings from the started host", async () => {
    const { state } = target(DEFAULT_SETTINGS);
    await startThisComputer(bridge("ws://127.0.0.1:52011/v1/hc"), state);
    expect(state.settings).toMatchObject({ mode: "loopback", loopbackUrl: "ws://127.0.0.1:52011/v1/hc", token: "t0k" });
  });

  test("boot restarts the local host for a saved loopback connection", async () => {
    const { state, calls } = target({
      ...DEFAULT_SETTINGS,
      mode: "loopback",
      loopbackUrl: "ws://127.0.0.1:1/v1/hc",
      token: "old",
    });
    await bootConnection(bridge("ws://127.0.0.1:52012/v1/hc"), state);
    expect(calls).toEqual(["restoring", "update"]);
    expect(state.settings.loopbackUrl).toBe("ws://127.0.0.1:52012/v1/hc");
  });

  describe("an app paired with this computer's own host (#5208)", () => {
    const own = { hostId: "own", hostName: "studio", hostKey: "k", directUrl: "" };
    const paired = { ...DEFAULT_SETTINGS, ...own, members: [own] };

    test("boot starts that host when nothing runs it, and is on loopback again", async () => {
      const asked: (readonly string[])[] = [];
      const { state, calls } = target(paired);
      await bootConnection(
        pairedShell(async (hostIds) => {
          asked.push(hostIds);
          return { url: "ws://127.0.0.1:52013/v1/hc", token: "t0k", hostId: "own" };
        }),
        state,
      );
      expect(asked).toEqual([["own"]]);
      expect(calls).toEqual(["restoring", "update"]);
      expect(state.settings).toMatchObject({
        mode: "loopback",
        loopbackUrl: "ws://127.0.0.1:52013/v1/hc",
        token: "t0k",
        hostId: "own",
        hostKey: "",
      });
    });

    test("with nothing to start, the pairing is dialled as it was", async () => {
      const { state, calls } = target(paired);
      await bootConnection(
        pairedShell(async () => null),
        state,
      );
      expect(calls).toEqual(["restoring", "start"]);
      expect(state.settings).toBe(paired);
    });

    test("paired with another machine, this computer's host starts beside that connection when the mesh holds it (#5262)", async () => {
      const other = { ...own, hostId: "other" };
      const elsewhere = { ...DEFAULT_SETTINGS, ...other, members: [other, own] };
      const asked: (readonly string[])[] = [];
      const started = Promise.withResolvers<void>();
      const { state, calls } = target(elsewhere);
      await bootConnection(
        pairedShell(async (hostIds) => {
          asked.push(hostIds);
          if (!hostIds.includes("own")) return null;
          started.resolve();
          return { url: "ws://127.0.0.1:52017/v1/hc", token: "t0k", hostId: "own" };
        }),
        state,
        undefined,
        async () => ["other", "own"],
      );
      await started.promise;
      expect(asked).toEqual([["other"], ["own"]]);
      expect(calls).toEqual(["restoring", "start"]);
      expect(state.settings).toBe(elsewhere);
    });

    test("with another machine paired as well, the started host is reached over the relay and no pairing is lost", async () => {
      const both = { ...paired, members: [own, { ...own, hostId: "other" }] };
      const { state, calls } = target(both);
      await bootConnection(
        pairedShell(async () => ({ url: "ws://127.0.0.1:52014/v1/hc", token: "t0k", hostId: "own" })),
        state,
      );
      expect(calls).toEqual(["restoring", "start"]);
      expect(state.settings).toBe(both);
    });

    test("a host that does not start says why, and a choice made meanwhile wins", async () => {
      const failure = { code: "hc-binary-missing", message: "not found", details: "raw" };
      const failed = target(paired);
      await bootConnection(
        pairedShell(() => Promise.reject(new HostStartError(failure))),
        failed.state,
      );
      expect(failed.failures).toEqual([failure]);
      const chosen = target(paired);
      await bootConnection(
        pairedShell(async () => {
          chosen.state.settings = DEFAULT_SETTINGS;
          return { url: "ws://127.0.0.1:52015/v1/hc", token: "t0k", hostId: "own" };
        }),
        chosen.state,
      );
      expect(chosen.calls).toEqual(["restoring"]);
      expect(chosen.state.settings).toBe(DEFAULT_SETTINGS);
    });

    test("an app ended before its choice was on disk starts the host its saved mesh names", async () => {
      const asked: (readonly string[])[] = [];
      const { state, calls } = target(DEFAULT_SETTINGS);
      await bootConnection(
        pairedShell(async (hostIds) => {
          asked.push(hostIds);
          return { url: "ws://127.0.0.1:52016/v1/hc", token: "t0k", hostId: "own" };
        }),
        state,
        undefined,
        async () => ["other", "own"],
      );
      expect(asked).toEqual([["other", "own"]]);
      expect(calls).toEqual(["restoring", "update"]);
      expect(state.settings).toMatchObject({ mode: "loopback", token: "t0k", hostId: "own" });

      const next = target(state.settings);
      await bootConnection(
        pairedShell(() => Promise.reject(new Error("the next start needs no help"))),
        next.state,
        undefined,
        () => Promise.reject(new Error("nor the saved mesh")),
      );
      expect(next.calls).toEqual(["restoring", "update"]);
      expect(next.state.settings).toMatchObject({ mode: "loopback", hostId: "own" });
    });

    test("a saved mesh of other machines only, or one that cannot be read, starts nothing", async () => {
      const others = target(DEFAULT_SETTINGS);
      await bootConnection(
        pairedShell(async () => null),
        others.state,
        undefined,
        async () => ["other"],
      );
      expect(others.calls).toEqual(["restoring", "start"]);
      const unread = target(DEFAULT_SETTINGS);
      await bootConnection(
        pairedShell(() => Promise.reject(new Error("asked"))),
        unread.state,
        undefined,
        () => Promise.reject(new Error("locked")),
      );
      expect(unread.calls).toEqual(["restoring", "start"]);
    });

    test("the saved mesh's host that does not start says why, and a retry starts this computer's host", async () => {
      const failure = { code: "hc-binary-missing", message: "not found", details: "raw" };
      const { state, calls, failures } = target(DEFAULT_SETTINGS);
      await bootConnection(
        pairedShell(() => Promise.reject(new HostStartError(failure))),
        state,
        undefined,
        async () => ["own"],
      );
      expect(calls).toEqual(["restoring", "update", "hostStartFailed"]);
      expect(state.settings.mode).toBe("loopback");
      expect(failures).toEqual([failure]);
    });

    test("an app that is paired with nothing asks for nothing", async () => {
      const { state, calls } = target(DEFAULT_SETTINGS);
      await bootConnection(
        pairedShell(() => Promise.reject(new Error("asked"))),
        state,
      );
      expect(calls).toEqual(["restoring", "start"]);
    });
  });

  test("a saved loopback link whose host does not start at boot reports the typed cause and is never tried", async () => {
    const failure = { code: "hc-binary-missing", message: "not found", path: "hc", details: "raw output" };
    const { state, calls, failures } = target({ ...DEFAULT_SETTINGS, mode: "loopback", token: "old" });
    await bootConnection({ startLocalHost: () => Promise.reject(new HostStartError(failure)) }, state);
    expect(calls).toEqual(["restoring", "hostStartFailed"]);
    expect(failures).toEqual([failure]);
  });

  test("a start that fails without a typed failure is reported as unknown, with its message", () => {
    expect(startFailure(new Error("spawn failed"))).toEqual({
      code: "unknown",
      message: "spawn failed",
      details: "spawn failed",
    });
  });

  test("a connection chosen while the host is starting is not overwritten", async () => {
    const saved = {
      ...DEFAULT_SETTINGS,
      mode: "loopback" as const,
      loopbackUrl: "ws://127.0.0.1:1/v1/hc",
      token: "old",
    };
    const { state, calls } = target(saved);
    const answer = Promise.withResolvers<{ url: string; token: string }>();
    const booting = bootConnection({ startLocalHost: () => answer.promise }, state);
    state.update({ ...DEFAULT_SETTINGS, mode: "relay" });
    answer.resolve({ url: "ws://127.0.0.1:2/v1/hc", token: "new" });
    await booting;
    expect(state.settings.mode).toBe("relay");
    expect(calls).toEqual(["restoring", "update"]);
  });

  test("boot only starts the connection outside the desktop app or in relay mode", async () => {
    const outside = target({ ...DEFAULT_SETTINGS, mode: "loopback" });
    await bootConnection(null, outside.state);
    const relay = target(DEFAULT_SETTINGS);
    await bootConnection(bridge("ws://x"), relay.state);
    expect([outside.calls, relay.calls]).toEqual([["start"], ["start"]]);
  });

  test("the bridge is read only when it has startLocalHost, and its answer is checked", async () => {
    expect(desktopBridge({})).toBeNull();
    expect(desktopBridge({ doriface: { version: "1" } })).toBeNull();
    const bad = desktopBridge({ doriface: { startLocalHost: async () => ({ url: 1 }) } });
    await expect(bad?.startLocalHost() ?? Promise.resolve()).rejects.toThrow("no local host address");
  });

  test("a start the shell reports as failed rejects with that failure, typed", async () => {
    const failure = {
      code: "hc-binary-missing",
      message: "not found",
      path: "hc",
      searched: ["/h/.local/bin", "/h/.cargo/bin"],
      details: "raw output",
    };
    const failed = desktopBridge({ doriface: { startLocalHost: async () => ({ failure }) } });
    const error: unknown = await failed?.startLocalHost().then(
      () => undefined,
      (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(HostStartError);
    expect(error instanceof HostStartError ? error.failure : undefined).toEqual(failure);
  });

  test("Choose hc is offered only by a shell that has it, and only a string answer is a chosen file", async () => {
    expect(desktopHcChooser({})).toBeNull();
    expect(desktopHcChooser({ doriface: { startLocalHost: async () => ({}) } })).toBeNull();
    const choose = desktopHcChooser({ doriface: { chooseHc: async () => "/opt/hc" } });
    expect(await choose?.()).toBe("/opt/hc");
    const odd = desktopHcChooser({ doriface: { chooseHc: async () => 7 } });
    expect(await odd?.()).toBeNull();
  });

  test("Install herdr-core is offered only by a shell that has it; its phases and answer are read as strings", async () => {
    expect(desktopHcInstaller({})).toBeNull();
    expect(desktopHcInstaller({ doriface: { chooseHc: async () => null } })).toBeNull();
    const phases: string[] = [];
    const install = desktopHcInstaller({
      doriface: {
        installHc: async (onPhase: (phase: unknown) => void) => {
          onPhase("download");
          onPhase(7);
          return { installed: { version: "0.1.18", path: "/h/.local/bin/herdr-core" } };
        },
      },
    });
    expect(await install?.((phase) => phases.push(phase))).toEqual({ version: "0.1.18" });
    expect(phases).toEqual(["download"]);
    const failed = desktopHcInstaller({
      doriface: { installHc: async () => ({ failed: { phase: "verify", message: "checksum mismatch" } }) },
    });
    expect(await failed?.(noop)).toEqual({ error: "checksum mismatch" });
    const odd = desktopHcInstaller({ doriface: { installHc: async () => 7 } });
    expect(await odd?.(noop)).toEqual({ error: "the desktop app gave no answer" });
  });

  test("the shell's navigations reach the app only as app paths, and only through a bridge that offers them", () => {
    const shown: string[] = [];
    let send: (path: unknown) => void = noop;
    onDesktopNavigate((path) => shown.push(path), {
      doriface: { onNavigate: (listener: (path: unknown) => void) => (send = listener) },
    });
    for (const path of ["/settings", "//evil.example/x", "https://evil.example/", 42, "/pair#h=1"]) send(path);
    onDesktopNavigate((path) => shown.push(`web ${path}`), {});
    onDesktopNavigate((path) => shown.push(`old ${path}`), { doriface: { version: "0.1.0" } });
    expect(shown).toEqual(["/settings", "/pair#h=1"]);
  });

  test("the page background goes to a bridge that can paint the window, and nowhere else", () => {
    const painted: unknown[] = [];
    setDesktopBackground("#131518", {
      doriface: { setWindowBackground: async (color: unknown) => painted.push(color) },
    });
    setDesktopBackground("#131518", {});
    setDesktopBackground("#131518", { doriface: { version: "0.1.0" } });
    expect(painted).toEqual(["#131518"]);
  });

  test("closing the window goes through a bridge that can close it, and says when there is none", () => {
    let closes = 0;
    expect(closeDesktopWindow({ doriface: { closeWindow: async () => void (closes += 1) } })).toBe(true);
    expect(closeDesktopWindow({})).toBe(false);
    expect(closeDesktopWindow({ doriface: { version: "0.1.0" } })).toBe(false);
    expect(closes).toBe(1);
  });

  test("Keep running in the background is offered only by a shell that can read and set it (#1500)", async () => {
    const saved: unknown[] = [];
    const shell = (platform: string, answer: unknown) => ({
      doriface: {
        platform,
        runInBackground: async () => answer,
        setRunInBackground: async (enabled: unknown) => {
          saved.push(enabled);
          return answer;
        },
      },
    });
    const mac = desktopBackgroundSetting(shell("darwin", true));
    expect(mac?.mac).toBe(true);
    expect(await mac?.read()).toBe(true);
    expect(await mac?.set(false)).toBe(true);
    const odd = desktopBackgroundSetting(shell("linux", "yes"));
    expect(odd?.mac).toBe(false);
    expect(await odd?.read()).toBe(false);
    expect(await odd?.set(true)).toBe(false);
    expect(saved).toEqual([false, true]);
    expect(desktopBackgroundSetting({})).toBeNull();
    expect(desktopBackgroundSetting({ doriface: { version: "0.1.0", runInBackground: async () => true } })).toBeNull();
  });
});

const LINK = "doriface://pair#h=host&k=k&s=s&p=p&r=wss%3A%2F%2Frelay";
/** A link that parses, so that pairing goes as far as loading its part. */
const key = (fill: number): string => Buffer.from(new Uint8Array(32).fill(fill)).toString("base64url");
const DEVICE_OFFER = `doriface://pair#${new URLSearchParams({
  h: hostIdOf(new Uint8Array(32).fill(7)),
  k: key(9),
  s: key(7),
  p: key(3),
  r: "wss://relay.example",
}).toString()}`;
const running = { code: "already-running", message: "another doriface-host is already running", details: "" };

const pairs = () => {
  const seen: string[] = [];
  const pair: PairRunningHost = async (link, into) => {
    seen.push(link);
    into.pair({ ...into.settings, mode: "relay", hostId: "host" });
  };
  return { seen, pair };
};

const offerLinkOf = (offer: unknown) =>
  desktopBridge({ doriface: { startLocalHost: async () => ({ failure: { ...running, offer } }) } })
    ?.startLocalHost()
    .then(
      () => undefined,
      (cause: unknown) => (cause instanceof HostStartError ? cause.failure.offerLink : "untyped"),
    );

const failingPair: PairRunningHost = () => Promise.reject(new Error("pairing refused"));

const shell = (offerLink?: string) => ({
  startLocalHost: () =>
    Promise.reject(new HostStartError(offerLink === undefined ? running : { ...running, offerLink })),
});

describe("a host already running as a service on this computer (#2805, LEAD ruling C)", () => {
  test("the shell's offer link reaches the page from the failure, and only as a string", async () => {
    expect([await offerLinkOf({ link: LINK }), await offerLinkOf({ link: 7 }), await offerLinkOf(undefined)]).toEqual([
      LINK,
      undefined,
      undefined,
    ]);
  });

  test("Use this computer pairs the app with the running host as a device, never starting a loopback link", async () => {
    const { state, calls } = target(DEFAULT_SETTINGS);
    const { seen, pair } = pairs();
    await startThisComputer(shell(LINK), state, pair);
    expect({ seen, calls, mode: state.settings.mode, hostId: state.settings.hostId }).toEqual({
      seen: [LINK],
      calls: ["pair"],
      mode: "relay",
      hostId: "host",
    });
  });

  test("boot with a saved loopback link pairs once with the running host instead of failing", async () => {
    const { state, calls } = target({ ...DEFAULT_SETTINGS, mode: "loopback", token: "old" });
    const { seen, pair } = pairs();
    await bootConnection(shell(LINK), state, pair);
    expect({ seen, calls, mode: state.settings.mode }).toEqual({
      seen: [LINK],
      calls: ["restoring", "pair"],
      mode: "relay",
    });
  });

  test("an already-running failure without an offer, or a pairing that fails, is reported as before", async () => {
    const plain = target({ ...DEFAULT_SETTINGS, mode: "loopback", token: "old" });
    const { pair } = pairs();
    await bootConnection(shell(), plain.state, pair);
    const refused = target({ ...DEFAULT_SETTINGS, mode: "loopback", token: "old" });
    await bootConnection(shell(LINK), refused.state, failingPair);
    expect([
      plain.calls,
      plain.failures.map((f) => f.code),
      refused.calls,
      refused.failures.map((f) => f.message),
    ]).toEqual([
      ["restoring", "hostStartFailed"],
      ["already-running"],
      ["restoring", "hostStartFailed"],
      ["pairing refused"],
    ]);
  });

  test.each([
    ["is refused", () => Promise.reject(new TypeError("Failed to fetch dynamically imported module"))],
    ["comes back empty, as when the page is about to reload", () => Promise.resolve(undefined as never)],
  ])("a pairing part whose load %s is told on screen, and nothing is paired", async (_, load) => {
    const { state, calls, failures } = target({ ...DEFAULT_SETTINGS, mode: "loopback", token: "old" });
    await bootConnection(shell(DEVICE_OFFER), state, (link, to, admit) => pairRunningHost(link, to, admit, load));
    expect(calls).toEqual(["restoring", "hostStartFailed"]);
    expect(failures.map(({ code, message }) => ({ code, message }))).toEqual([
      { code: "unknown", message: "A part of Doriterm did not load. Quit and reopen Doriterm, then try again." },
    ]);
  });
});

test("the app answers for itself with its own digits, and stops waiting when the host does not take them", async () => {
  const sent: string[] = [];
  const answers = (admitted: () => Promise<boolean>) => {
    const wait = answerForThisApp((digits) => {
      sent.push(digits);
      return admitted();
    });
    wait.onWaiting({ digits: "482 913", forMs: 30_000 });
    return wait.signal;
  };
  const taken = answers(() => Promise.resolve(true));
  const refused = answers(() => Promise.resolve(false));
  const failed = answers(() => Promise.reject(new Error("no shell")));
  await Promise.resolve();
  await Promise.resolve();
  expect([taken.aborted, refused.aborted, failed.aborted]).toEqual([false, true, true]);
  expect(sent).toEqual(["482 913", "482 913", "482 913"]);
});
