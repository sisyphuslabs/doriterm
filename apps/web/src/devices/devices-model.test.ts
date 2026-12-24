import type { HostInfo, MachineView } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import type { MachineEntry } from "../roster/machine-entries.ts";
import type { ListedSpace } from "../workspace/model.ts";
import { pairedDeviceOf } from "../desktop/pair-bridge.ts";
import { deviceRows, machineRows, machineStateOf, reachableMachines } from "./devices-model.ts";
import { COUNTING, machineCounts } from "./machine-counts.ts";

const NOW = Date.UTC(2026, 10, 30, 12);
const HOUR = 3_600_000;

const entry = (name: string, state: string, local = false): MachineEntry => ({
  id: local ? "local" : `machine:${name}`,
  core: `${name}-core`,
  name,
  local,
  state,
  first: undefined,
});

const view = (name: string, state: string, fields: Partial<MachineView> = {}): MachineView => ({
  name,
  state,
  host: name,
  id: `${name}-id`,
  target: "build-box.example",
  version: "0.1.22",
  ...fields,
});

const space = (id: string, machine: string | undefined, addresses: readonly string[]): ListedSpace => ({
  id,
  name: id,
  tabs: addresses.length,
  ...(machine === undefined ? {} : { machine }),
  addresses,
  tabPanes: addresses.map((address) => [address]),
  tabNames: addresses.map(() => ""),
  tabPins: addresses.map(() => false),
  dir: "",
});

describe("machineRows", () => {
  const entries = [
    entry("studio", "connected", true),
    entry("build-box", "connected"),
    entry("gpu-1", "needs_login"),
    entry("laptop", "unreachable"),
    entry("odd", "rebooting"),
  ];
  const views = [
    view("build-box", "connected", { via: true }),
    view("gpu-1", "needs_login"),
    view("laptop", "unreachable", { since_ms: NOW - 2 * HOUR }),
    view("odd", "rebooting"),
  ];
  const spaces = [
    space("s1", undefined, ["t1", "t2"]),
    space("s2", undefined, ["t3"]),
    space("s3", "build-box", ["build-box/t1"]),
  ];
  const counts = machineCounts(spaces, (address) => address !== "t3");
  const rows = machineRows(entries, views, counts, NOW);

  test("each state takes its one action, and a word hc did not define reads as connecting, never a fifth state", () => {
    expect(rows.map((row) => [row.name, row.state, row.action])).toEqual([
      ["studio", "connected", "open"],
      ["build-box", "connected", "open"],
      ["gpu-1", "needs_login", "sign-in"],
      ["laptop", "unreachable", "retry"],
      ["odd", "connecting", "wait"],
    ]);
    expect(machineStateOf("connected")).toBe("connected");
  });

  test("a connected machine counts its live terminals and spaces, and Open selects its first space", () => {
    expect(rows[0]).toMatchObject({ detail: "2 terminals · 2 spaces", space: "s1", subline: "This machine" });
    expect(rows[1]).toMatchObject({ detail: "1 terminal · 1 space", space: "s3", subline: "hc 0.1.22" });
  });

  test("an unreachable machine says when it was last seen, and a machine with no spaces leaves Open to start one", () => {
    expect(rows[3]).toMatchObject({ subline: "last seen 2h ago", detail: "Asleep or offline", space: undefined });
    expect(rows[2]?.detail).toBe("Sign in to reach it");
  });

  test("the sidebar count is the machines that answer now, out of all", () => {
    expect(reachableMachines(entries, null)).toEqual({ value: 2, spoken: "2 of 5 machines reachable" });
  });

  test("while this page is cut off no machine reads connected, each says why, and Open still shows its space", () => {
    const why = "Not connected to studio";
    const cut = machineRows(entries, views, counts, NOW, undefined, why);
    expect(cut.map((row) => [row.state, row.detail, row.problem])).toEqual(
      entries.map(() => ["connecting", why, undefined]),
    );
    expect(cut.map((row) => row.action)).toEqual(rows.map((row) => row.action));
    expect(reachableMachines(entries, why)).toEqual({ value: 0, spoken: "0 of 5 machines reachable" });
  });
});

test("a machine reads as the mockup draws it: its host's system and architecture, the relay, and load when hc gives it", () => {
  const relay = "'/opt/doriface/bin/doriface-host' connect --mesh h-box";
  const hosts = new Map<string | null, HostInfo>([
    [null, { v: 1, os: "darwin", release: "26", arch: "arm64" }],
    ["build-box", { v: 1, os: "linux", arch: "x86_64" }],
    ["laptop", { v: 1, os: "darwin" }],
  ]);
  const rows = machineRows(
    [entry("studio", "connected", true), entry("build-box", "connected"), entry("laptop", "unreachable")],
    [
      Object.assign(view("build-box", "connected", { target: relay, via: true }), { load: 3.14 }),
      view("laptop", "unreachable", { since_ms: NOW - 2 * HOUR }),
    ],
    machineCounts([space("s", "build-box", ["build-box/t1", "build-box/t2"])], () => true),
    NOW,
    (machine) => hosts.get(machine),
  );
  expect(rows.map((row) => [row.subline, row.detail])).toEqual([
    // Nothing counted for this machine: its count is not known, so it is not a zero (#3226).
    ["This machine · macOS 26", COUNTING],
    ["Linux · x86_64 · via relay", "2 terminals · load 3.1"],
    ["macOS · last seen 2h ago", "Asleep or offline"],
  ]);
});

const routed = (target: string, via: boolean) =>
  machineRows(
    [entry("box", "connected")],
    [view("box", "connected", { target, via, version: "" })],
    new Map(),
    NOW,
    () => ({ v: 1, os: "linux" }),
  )[0]?.subline;

test("every route reads as a person says it: relay, ssh, or nothing for any other command", () => {
  expect(routed("'/opt/doriface/bin/doriface-host' connect --mesh h", true)).toBe("Linux · via relay");
  expect(routed("", false)).toBe("Linux · via relay");
  expect(routed("me@gpu-1", false)).toBe("Linux · ssh");
  expect(routed("modal shell gpu-1", true)).toBe("Linux");
  expect(routed("modal shell gpu-1", true)).not.toContain("command");
});

test("a Windows mesh line, quoted with .exe, reads via relay like the others", () => {
  const windows = '"C:\\Program Files\\Doriterm\\doriface-host.exe" connect --mesh h-box';
  const [row] = machineRows(
    [entry("win-box", "connected")],
    [view("win-box", "connected", { target: windows, via: true })],
    new Map(),
    NOW,
  );
  expect(row?.subline).toBe("via relay · hc 0.1.22");
});

test("paired devices show what they run in, what they may do and whether they are on now; a phone says when it paired, a browser its origin", () => {
  const rows = deviceRows(
    [
      {
        id: "a1b2",
        name: "iPhone",
        pairedAt: new Date(NOW - 3 * 24 * HOUR).toISOString(),
        client: "Safari",
        online: true,
        access: "control",
      },
      {
        id: "e5f6",
        name: "Browser",
        pairedAt: new Date(NOW).toISOString(),
        client: "Chrome",
        origin: "app.doriterm.com",
        online: false,
        access: "read",
      },
      { id: "c3d4", name: "Tablet", pairedAt: "not a date" },
      ...[
        pairedDeviceOf({
          id: "g7h8",
          name: "Pad",
          pairedAt: new Date(NOW - 24 * HOUR).toISOString(),
          client: "",
          origin: "",
        }),
      ].filter((d) => d !== undefined),
    ],
    NOW,
  );
  expect(rows.map((row) => [row.subline, row.detail, row.state, row.browser])).toEqual([
    ["Safari · paired 3 days ago", "Can type into lanes", "online", false],
    ["app.doriterm.com · Chrome", "Read only", "idle", true],
    // A host that does not say whether it is on never reads as idle.
    ["c3d4", "", "paired", false],
    // An empty client or origin from the host is absent, never a blank before the separator.
    ["g7h8 · paired 1 day ago", "", "paired", false],
  ]);
});
