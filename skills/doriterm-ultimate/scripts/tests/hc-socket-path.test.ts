import { afterEach, describe, expect, jest, test } from "bun:test";
import { DoritermError } from "../src/errors.ts";
import { hcSocketPath, type HcWhere } from "../src/hc-socket.ts";
import { hcRpc } from "../src/rpc.ts";
import { fakePeer } from "./support/fake-peer.ts";

const CONFIG = "/home/me/.config/herdr-core/config.toml";

const at = (
  env: Readonly<Record<string, string>>,
  present: readonly string[] = [],
  files: Readonly<Record<string, string>> = {},
): HcWhere => ({
  env,
  home: "/home/me",
  uid: 1000,
  exists: (path) => present.includes(path),
  read: (path) => files[path],
});

const kindOf = (work: () => unknown): string => {
  try {
    work();
    return "returned";
  } catch (error) {
    return error instanceof DoritermError ? error.code : String(error);
  }
};

afterEach(() => {
  jest.useRealTimers();
});

describe("where the core listens", () => {
  test("on Linux, the runtime dir's socket, then /run/user/<uid>", () => {
    const runtime = "/run/x/herdr-core/default.sock";
    const perUser = "/run/user/1000/herdr-core/default.sock";

    expect(hcSocketPath({}, at({ XDG_RUNTIME_DIR: "/run/x" }, [runtime, perUser]))).toBe(runtime);
    expect(hcSocketPath({}, at({ XDG_RUNTIME_DIR: "/run/x" }, [perUser]))).toBe(perUser);
  });

  test("on macOS, with no runtime socket, the session socket in the state dir", () => {
    expect(hcSocketPath({ session: "lab" }, at({}))).toBe(
      "/home/me/.local/state/herdr-core/lab/lab.sock",
    );
  });

  test("the option, then HC_SOCKET, then the config's socket, then the default", () => {
    const files = { [CONFIG]: 'socket = "/srv/cfg.sock"\n' };

    expect(hcSocketPath({ socket: "/o.sock" }, at({ HC_SOCKET: "/e.sock" }, [], files))).toBe(
      "/o.sock",
    );
    expect(hcSocketPath({}, at({ HC_SOCKET: "/e.sock" }, [], files))).toBe("/e.sock");
    expect(hcSocketPath({}, at({}, [], files))).toBe("/srv/cfg.sock");
    expect(
      hcSocketPath(
        {},
        at({ XDG_CONFIG_HOME: "/cfg" }, [], {
          "/cfg/herdr-core/config.toml": 'socket = "/x.sock"',
        }),
      ),
    ).toBe("/x.sock");
  });

  test("an empty variable counts as unset, so every path stays absolute", () => {
    const empty = {
      HC_SOCKET: "",
      HC_SESSION: "",
      XDG_STATE_HOME: "",
      XDG_RUNTIME_DIR: "",
      XDG_CONFIG_HOME: "",
    };
    const files = { [CONFIG]: 'socket = "/srv/cfg.sock"' };

    expect(hcSocketPath({}, at(empty))).toBe(
      "/home/me/.local/state/herdr-core/default/default.sock",
    );
    expect(hcSocketPath({}, at(empty, [], files))).toBe("/srv/cfg.sock");
  });

  test("a config hc could not read either is an error, and is not read when not needed", () => {
    const broken = { [CONFIG]: "socket = [" };

    expect(kindOf(() => hcSocketPath({}, at({}, [], broken)))).toBe("hc_config");
    expect(kindOf(() => hcSocketPath({}, at({}, [], { [CONFIG]: "socket = 3" })))).toBe(
      "hc_config",
    );
    expect(hcSocketPath({ socket: "/o.sock" }, at({}, [], broken))).toBe("/o.sock");
  });

  test("an explicit session picks that session's socket over HC_SOCKET and the config's", () => {
    const files = { [CONFIG]: 'socket = "/srv/cfg.sock"' };

    expect(
      hcSocketPath({ session: "lab" }, at({ HC_SOCKET: "/run/default.sock" }, [], files)),
    ).toBe("/home/me/.local/state/herdr-core/lab/lab.sock");
  });

  test("an empty socket or session option counts as unset", () => {
    const files = { [CONFIG]: 'socket = "/srv/cfg.sock"' };

    expect(hcSocketPath({ socket: "" }, at({ HC_SOCKET: "/e.sock" }))).toBe("/e.sock");
    expect(hcSocketPath({ socket: "", session: "" }, at({}, [], files))).toBe("/srv/cfg.sock");
  });

  test("a config socket under ~ is in the home dir, a relative one beside the config", () => {
    const socketIn = (value: string): string =>
      hcSocketPath({}, at({}, [], { [CONFIG]: `socket = "${value}"` }));

    expect(socketIn("~/hc/cfg.sock")).toBe("/home/me/hc/cfg.sock");
    expect(socketIn("run/cfg.sock")).toBe("/home/me/.config/herdr-core/run/cfg.sock");
    expect(socketIn("../x.sock")).toBe("/home/me/.config/x.sock");
  });

  test("a config path that cannot be read is hc_config, a missing one is no config", () => {
    const unreadable: HcWhere = {
      ...at({}),
      read: () => {
        throw new Error("EISDIR: illegal operation on a directory");
      },
    };

    expect(kindOf(() => hcSocketPath({}, unreadable))).toBe("hc_config");
    expect(hcSocketPath({}, at({}))).toBe("/home/me/.local/state/herdr-core/default/default.sock");
  });
});

describe("how long a call waits for the core", () => {
  test("with no timeout, the config's wait_timeout plus a margin", async () => {
    const peer = fakePeer(() => undefined);
    const where = at({}, [], { [CONFIG]: "wait_timeout = 600" });
    jest.useFakeTimers();
    const call = hcRpc(
      { socket: peer.path },
      where,
    )("terminal.wait").catch((error: unknown) =>
      error instanceof DoritermError ? error.code : String(error),
    );
    await peer.request;

    jest.advanceTimersByTime(659_999);
    expect(jest.getTimerCount()).toBe(1);
    jest.advanceTimersByTime(1);

    expect(await call).toBe("hc_timeout");
    peer.stop();
  });
});
