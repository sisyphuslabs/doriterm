import { describe, expect, test } from "bun:test";
import type { JsonValue } from "@doriface/protocol";
import { ATTACHED_DOC } from "./attached-doc.ts";
import { ATTACHED_GRACE_MS, ATTACHED_POLL_MS, AttachedMirror } from "./attached-mirror.ts";
import type { MemberEntry } from "./authorize-index.ts";
import type { MeshView } from "./mesh-view.ts";
import type { DocStore } from "./status-doc.ts";
import { FakeClock } from "./testing/fake-clock.ts";
import { FakeMachines, hcError } from "./testing/fake-machines.ts";
import { hostIdFor } from "./testing/hc-mesh.ts";
import { attachedVia, meshVia } from "./via.ts";

const PROGRAM = "/opt/doriface-host";
const STATE = "/state";
const member = (name: string, kind: MemberEntry["kind"] = "machine"): MemberEntry => ({
  signPub: `sign-${name}`,
  hostId: hostIdFor(name),
  noisePub: `noise-${name}`,
  devicePub: undefined,
  name,
  hcId: `core-${name}`,
  kind,
});
const [self, a, client] = [member("self"), member("a"), member("c", "client")];
const viewOf = (...members: readonly MemberEntry[]): MeshView => ({ members: [self, ...members], revoked: [] });
const docOf = (owner: MemberEntry, ...names: readonly string[]): JsonValue => ({
  v: 1,
  self: owner.hostId,
  machines: names.map((name) => ({ name, temporary: true })),
});

/** herdr's documents: this core's own, and each connected machine's under its line name; a line can be down. */
class FakeDocs implements DocStore {
  readonly docs = new Map<string, JsonValue>();
  readonly down = new Set<string>();

  get(name: string, on = "here"): Promise<{ readonly value: JsonValue; readonly version: number }> {
    if (this.down.has(on)) return Promise.reject(hcError("unreachable", `${on} is not connected`));
    return Promise.resolve({ value: this.docs.get(`${on}/${name}`) ?? null, version: 1 });
  }

  set(name: string, value: JsonValue): Promise<{ readonly version: number }> {
    this.docs.set(`here/${name}`, value);
    return Promise.resolve({ version: 2 });
  }
}

function mirrored() {
  const clock = new FakeClock();
  const machines = new FakeMachines(clock);
  const docs = new FakeDocs();
  const mirror = new AttachedMirror({
    machines,
    docs,
    program: PROGRAM,
    stateDir: STATE,
    selfHostId: self.hostId,
    clock,
    log,
  });
  machines.seed({ name: "a", target: meshVia(PROGRAM, STATE, a.hostId), via: true, id: a.hcId });
  return { clock, machines, docs, mirror };
}

const log = (): void => undefined;

const viaTo = (owner: MemberEntry, name: string): string => attachedVia(PROGRAM, STATE, { hostId: owner.hostId, name });

describe("a machine attached to one member is listed on every member (#2997)", () => {
  test("A's machine is added here through A, temporary as on A, and removed when A drops it", async () => {
    const { clock, machines, docs, mirror } = mirrored();
    docs.docs.set(`a/${ATTACHED_DOC}`, docOf(a, "box1"));
    await mirror.viewChanged(viewOf(a));
    const added = (await machines.list()).find((machine) => machine.name === "box1");
    expect(added).toMatchObject({ target: viaTo(a, "box1"), via: true, temporary: true });

    docs.docs.set(`a/${ATTACHED_DOC}`, docOf(a));
    await clock.advance(ATTACHED_POLL_MS);
    await mirror.sync();
    expect((await machines.list()).map((machine) => machine.name)).toEqual(["a"]);
    mirror.stop();
  });

  test("a name this core uses already takes the member's fallback name", async () => {
    const { machines, docs, mirror } = mirrored();
    machines.seed({ name: "box1", target: "me@box1" });
    machines.failAdds.set("box1", [hcError("name_taken")]);
    docs.docs.set(`a/${ATTACHED_DOC}`, docOf(a, "box1"));
    await mirror.viewChanged(viewOf(a));
    const fallback = `box1-${a.hostId.slice(0, 4)}`;
    expect((await machines.list()).find((machine) => machine.name === fallback)?.target).toBe(viaTo(a, "box1"));
    mirror.stop();
  });

  test("a member that leaves takes its machines away at once", async () => {
    const { machines, docs, mirror } = mirrored();
    docs.docs.set(`a/${ATTACHED_DOC}`, docOf(a, "box1"));
    await mirror.viewChanged(viewOf(a));
    await mirror.viewChanged(viewOf());
    expect((await machines.list()).map((machine) => machine.name)).toEqual(["a"]);
    mirror.stop();
  });

  test("an unreachable member keeps its machines for the grace, and loses them after it", async () => {
    const { clock, machines, docs, mirror } = mirrored();
    docs.docs.set(`a/${ATTACHED_DOC}`, docOf(a, "box1"));
    await mirror.viewChanged(viewOf(a));
    docs.down.add("a");
    await clock.advance(ATTACHED_GRACE_MS - ATTACHED_POLL_MS);
    await mirror.sync();
    expect((await machines.list()).map((machine) => machine.name)).toEqual(["a", "box1"]);
    await clock.advance(2 * ATTACHED_POLL_MS);
    await mirror.sync();
    expect((await machines.list()).map((machine) => machine.name)).toEqual(["a"]);
    mirror.stop();
  });

  test("this host shares only its own plain machines: never a mesh line, a line through a member, or a member's core", async () => {
    const { machines, docs, mirror } = mirrored();
    docs.docs.set(`a/${ATTACHED_DOC}`, docOf(a, "box1"));
    machines.seed({ name: "mine", target: "me@mine" });
    machines.seed({ name: "fly", target: "fly ssh console -C", via: true });
    machines.seed({ name: "a-direct", target: "me@a", id: a.hcId });
    await mirror.viewChanged(viewOf(a));
    expect(docs.docs.get(`here/${ATTACHED_DOC}`)).toEqual({
      v: 1,
      self: self.hostId,
      machines: [
        { name: "mine", temporary: false },
        { name: "fly", temporary: false },
      ],
    });
    mirror.stop();
  });

  test("a client member's document adds nothing: a client attaches no machine to share", async () => {
    const { machines, docs, mirror } = mirrored();
    machines.seed({ name: "c", target: meshVia(PROGRAM, STATE, client.hostId), via: true });
    docs.docs.set(`c/${ATTACHED_DOC}`, docOf(client, "box1"));
    await mirror.viewChanged(viewOf(a, client));
    expect((await machines.list()).map((machine) => machine.name)).toEqual(["a", "c"]);
    mirror.stop();
  });

  test("a machine this core reaches already is not added again on every poll", async () => {
    const { clock, machines, docs, mirror } = mirrored();
    machines.failAdds.set("box1", [hcError("already_added")]);
    docs.docs.set(`a/${ATTACHED_DOC}`, docOf(a, "box1"));
    await mirror.viewChanged(viewOf(a));
    await clock.advance(2 * ATTACHED_POLL_MS);
    await mirror.sync();
    expect(machines.calls.filter((call) => call.endsWith("add box1"))).toHaveLength(1);
    mirror.stop();
  });

  test("a document that is not the member's own (another self, a bad name) adds nothing", async () => {
    const { machines, docs, mirror } = mirrored();
    docs.docs.set(`a/${ATTACHED_DOC}`, { v: 1, self: self.hostId, machines: [{ name: "box1", temporary: false }] });
    await mirror.viewChanged(viewOf(a));
    docs.docs.set(`a/${ATTACHED_DOC}`, { v: 1, self: a.hostId, machines: [{ name: "x; rm -rf /", temporary: false }] });
    await mirror.sync();
    expect((await machines.list()).map((machine) => machine.name)).toEqual(["a"]);
    mirror.stop();
  });
});
