import { afterEach, describe, expect, test } from "bun:test";
import type { TelemetryAttributes, TrackResult } from "@doriface/telemetry";
import { HostEvents } from "../telemetry/host-events.ts";
import { finishJoining, hostMesh, joining, removeHostMeshes } from "../testing/host-mesh-harness.ts";
import { removeSides, side } from "../testing/join-harness.ts";
import { commandBench, removeBenches } from "../testing/mesh-commands-bench.ts";
import { machine } from "../testing/mesh-history.ts";

afterEach(() => {
  removeBenches();
  removeSides();
  removeHostMeshes();
});

/** HostEvents over a sink that keeps each mesh action as "action outcome members". */
function recordedActions() {
  const actions: string[] = [];
  const first = Promise.withResolvers<void>();
  const sink = {
    track: (_: string, attributes: TelemetryAttributes = {}): TrackResult => {
      const members = attributes["omo.member_count"] ?? "-";
      actions.push(`${String(attributes["omo.action"])} ${String(attributes["omo.outcome"])} ${String(members)}`);
      first.resolve();
      return { kind: "queued", id: String(actions.length) };
    },
  };
  return { events: new HostEvents(sink), actions, recorded: first.promise };
}

describe("the mesh actions a host records", () => {
  test("a signed revoke is one success with the members left; a preview records nothing", async () => {
    const { events, actions } = recordedActions();
    const f = machine("f"),
      a = machine("a"),
      b = machine("b");
    const it = commandBench(f, undefined, events);
    it.mesh.admit(f, a);
    it.mesh.admit(f, b);
    it.ready();
    await it.commands.revoke({ member: "a", compromised: false, yes: false, preview: true });
    expect(actions).toEqual([]);
    await it.commands.revoke({ member: "a", compromised: false, yes: true });
    expect(actions).toEqual(["revoke success 2"]);
  });

  test("a leave is one success with the members it leaves behind", async () => {
    const { events, actions } = recordedActions();
    const f = machine("f"),
      a = machine("a");
    const it = commandBench(f, undefined, events);
    it.mesh.admit(f, a);
    it.ready();
    await it.commands.leave();
    expect(actions).toEqual(["leave success 1"]);
  });

  test("a join this host admits into its mesh is one approve with the mesh's new size, and founds nothing", async () => {
    const { events, actions, recorded } = recordedActions();
    const fixture = hostMesh();
    fixture.mesh.found(fixture.m.identity, { name: "alpha", hcId: "core" });
    const host = fixture.create(events);
    const b = side("beta");
    const { joined } = await joining(fixture, host, b);
    await finishJoining(fixture, b, joined);
    await recorded;
    expect(actions).toEqual(["approve success 2"]);
  });
});
