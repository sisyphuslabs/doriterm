import { describe, expect, test } from "bun:test";
import type { MachineView } from "@doriface/protocol";
import { renderToStaticMarkup } from "react-dom/server";
import type { MachineEntry } from "../roster/machine-entries.ts";
import { FilesMachineChip, FilesMachineRail } from "./files-machine-rail.tsx";
import { filesMachines, machineUnavailable } from "./files-machines.ts";

const entry = (name: string, local: boolean, state: string): MachineEntry => ({
  id: local ? "local" : `m:${name}`,
  core: local ? "c-local" : `c-${name}`,
  name,
  local,
  state,
  first: undefined,
});

const view = (name: string, state: string, why?: string): MachineView => ({
  host: `${name}.local`,
  id: `c-${name}`,
  name,
  state,
  target: `doriface-host connect ${name}`,
  version: "0.1.23",
  via: true,
  ...(why === undefined ? {} : { why }),
});

describe("Files multi-machine list and unavailable reasons (#3421)", () => {
  test("preserves useMachinesContext().entries order (local first, added in same order)", () => {
    const entries = [
      entry("macbook", true, "connected"),
      entry("alpha", false, "connected"),
      entry("beta", false, "reconnecting"),
      entry("gamma", false, "unreachable"),
    ];
    const list = filesMachines(entries, { id: "c-local", name: "macbook" }, null);
    expect(list.map((m) => [m.name, m.on, m.label, m.connected])).toEqual([
      ["macbook", null, "local", true],
      ["alpha", "alpha", "connected", true],
      ["beta", "beta", "reconnecting", false],
      ["gamma", "gamma", "offline", false],
    ]);
  });

  test("draws no machine as connected while this page is cut off, and keeps them all listed", () => {
    const entries = [
      entry("macbook", true, "connected"),
      entry("alpha", false, "connected"),
      entry("beta", false, "unreachable"),
    ];
    const cut = filesMachines(entries, { id: "c-local", name: "macbook" }, null, true);
    expect(cut.map((m) => [m.name, m.label, m.connected, m.alarm])).toEqual([
      ["macbook", "local", false, false],
      ["alpha", "unknown", false, false],
      ["beta", "unknown", false, false],
    ]);
    expect(filesMachines([], { id: "c-local", name: "macbook" }, null, true)[0]?.connected).toBe(false);
  });

  test("reports plain-words reason for offline, reconnecting, and needs_login machines instead of empty tree", () => {
    const entries = [
      entry("macbook", true, "connected"),
      entry("sleepy", false, "unreachable"),
      entry("redial", false, "reconnecting"),
      entry("authbox", false, "needs_login"),
    ];
    const views = [
      view("sleepy", "unreachable", "closed with 4408"),
      view("redial", "reconnecting"),
      view("authbox", "needs_login"),
    ];

    expect(machineUnavailable(null, entries, views, true)).toBeNull();

    const offline = machineUnavailable("sleepy", entries, views, true);
    expect(offline?.kind).toBe("offline");
    expect(offline?.title).toBe("sleepy is offline");
    expect(offline?.detail).toContain("didn't answer in time");
    expect(offline?.retryable).toBe(true);

    const reconnecting = machineUnavailable("redial", entries, views, true);
    expect(reconnecting?.kind).toBe("reconnecting");
    expect(reconnecting?.title).toBe("Reconnecting to redial");

    const login = machineUnavailable("authbox", entries, views, true);
    expect(login?.kind).toBe("needs_login");
    expect(login?.title).toBe("authbox needs login");

    const missing = machineUnavailable("removed", entries, views, true);
    expect(missing?.kind).toBe("offline");
    expect(missing?.title).toBe("removed is offline");
    expect(missing?.retryable).toBe(false);
    expect(missing?.detail).toContain("Open Devices");
    expect(machineUnavailable("removed", [], [], true)?.kind).toBe("offline");
  });

  test("rail renders 28px/12px rows, dot + state text, offline dimmed but selectable, and exactly one Tab stop", () => {
    const machines = filesMachines(
      [
        entry("macbook", true, "connected"),
        entry("build-box", false, "connected"),
        entry("sleepy", false, "unreachable"),
      ],
      { id: "c-local", name: "macbook" },
      "build-box",
    );

    const html = renderToStaticMarkup(
      <FilesMachineRail machines={machines} currentOn="build-box" onSelect={() => undefined} />,
    );

    expect(html).toContain('data-slot="files-machine-rail"');
    expect(html).toContain("h-7");
    expect(html).toContain("text-xs");
    expect(html).toContain("macbook");
    expect(html).toContain("build-box");
    expect(html).toContain("sleepy");
    expect(html).toContain("offline");
    expect(html).toContain("text-muted-foreground");
    expect(html).not.toContain("opacity-65");
    expect(html).not.toContain("disabled");
    // Exactly one Tab stop (tabindex="0") for the rail listbox.
    expect(html.match(/tabIndex="0"|tabindex="0"/g)).toHaveLength(1);
    expect(html.match(/role="option"/g)).toHaveLength(3);
  });

  test("compact machine chip renders active machine name and coarse 44px touch target", () => {
    const machines = filesMachines(
      [entry("macbook", true, "connected"), entry("build-box", false, "connected")],
      { id: "c-local", name: "macbook" },
      "build-box",
    );

    const html = renderToStaticMarkup(
      <FilesMachineChip machines={machines} currentOn="build-box" onSelect={() => undefined} />,
    );

    expect(html).toContain('data-slot="files-machine-chip"');
    expect(html).toContain("build-box");
    expect(html).toContain("coarse:min-h-11");
  });
});
