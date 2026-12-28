import { MAX_MESH_NOTICES } from "@doriface/protocol";
import { fingerprintOf, generateX25519 } from "@doriface/crypto";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IDLE_MESH_HOOKS } from "../mesh/host-hooks.ts";
import { storedMeshStatus } from "../mesh/status-store.ts";
import { formatMeshStatus } from "../mesh/status-text.ts";
import { DEVICES_FILE, DeviceStore } from "../state/devices.ts";
import { loadHostIdentity } from "../state/host-keys.ts";
import { joinMarks } from "../system-log/join-marks.ts";
import type { JoinMark } from "../system-log/join-mark.ts";
import type { SystemLog } from "../system-log/system-log.ts";
import { machine, MeshFixture } from "../testing/mesh-history.ts";
import { meshCommand } from "./mesh.ts";
import { listJoins } from "./mesh-joins.ts";

let dir = "";
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const scratch = (): string => (dir = mkdtempSync(join(tmpdir(), "dh-joins-")));

async function joins(): Promise<{ readonly code: number; readonly lines: readonly string[] }> {
  let text = "";
  const code = await meshCommand(["joins", "--state-dir", dir], (chunk) => void (text += chunk));
  return { code, lines: text.trimEnd().split("\n") };
}

test("mesh joins lists every join of the last 7 days, also those past the newest that status shows", async () => {
  const founder = machine("studio");
  const mesh = new MeshFixture(scratch(), founder);
  const joiners = Array.from({ length: MAX_MESH_NOTICES + 5 }, (_, index) => machine(`box-${index}`));
  mesh.admitAll(founder, joiners);
  const { code, lines } = await joins();
  expect(code).toBe(0);
  expect(lines).toHaveLength(joiners.length);
  for (const [index, joiner] of joiners.entries()) {
    expect(lines[index]).toContain(`new member: ${joiner.name} joined via studio, admitted by studio, `);
    expect(lines[index]).toContain(fingerprintOf(joiner.identity.noise.publicKey));
  }
  // The status leaves the oldest out, and says where every one is.
  const status = storedMeshStatus(mesh.store, founder.identity, IDLE_MESH_HOOKS);
  const shown = status === undefined ? "" : formatMeshStatus(status);
  expect(shown).not.toContain("new member: box-0 ");
  expect(shown).toContain("and 5 more new members in the last 7 days\nto see every one: doriface-host mesh joins\n");
});

test("mesh joins says when nobody joined, when joins may be missing, and when the host is in no mesh", async () => {
  scratch();
  expect(await joins()).toEqual({ code: 1, lines: ["this host is in no mesh"] });
  const founder = machine("studio");
  const mesh = new MeshFixture(dir, founder);
  expect(await joins()).toEqual({ code: 0, lines: ["nobody joined in the last 7 days"] });
  mesh.admit(founder, machine("laptop"));
  writeFileSync(join(dir, "mesh-joins.json"), "{not json");
  const { code, lines } = await joins();
  expect([code, lines]).toEqual([1, ["joins may be missing here: this host's record of new members was damaged"]]);
});

/** A host with one machine and one device that came in, and what the system's log holds of them. */
function told() {
  const marks: JoinMark[] = [];
  const system: SystemLog = {
    write: async (_host, mark) => void marks.push(mark),
    read: async () => ({ marks }),
  };
  const { hostId } = loadHostIdentity(scratch());
  const heard = joinMarks(system, hostId, () => {});
  const founder = machine("studio");
  const mesh = new MeshFixture(dir, founder);
  mesh.admit(founder, machine("laptop"));
  heard.joined(mesh.store.joinLog.standing(new Date()));
  new DeviceStore(dir, { paired: heard.paired }).add(generateX25519().publicKey, "phone");
  const list = async (on: SystemLog | undefined = system) => {
    let text = "";
    const code = await listJoins(dir, (chunk) => void (text += chunk), on);
    return { code, lines: text.trimEnd().split("\n") };
  };
  return { marks, system, list };
}

describe("mesh joins beside the system's own log", () => {
  test("records that hold everybody the system tells of add nothing", async () => {
    const { marks, list } = told();
    expect(marks.map(({ name }) => name)).toEqual(["laptop", "phone"]);
    expect(await list()).toMatchObject({ code: 0, lines: [expect.stringContaining("laptop joined")] });
  });

  test.each<[string, string, () => void]>([
    ["laptop", "the record of joins that is gone", () => rmSync(join(dir, "mesh-joins.json"))],
    [
      "phone",
      "a list of devices without it",
      () => {
        const file = join(dir, DEVICES_FILE);
        const { version } = JSON.parse(readFileSync(file, "utf8"));
        writeFileSync(file, JSON.stringify({ version, devices: [] }));
      },
    ],
    ["phone", "a list of devices that cannot be read", () => writeFileSync(join(dir, DEVICES_FILE), "{ not json")],
    [
      "laptop",
      "both files of the mesh that are gone",
      () => {
        rmSync(join(dir, "mesh.json"));
        rmSync(join(dir, "mesh-joins.json"));
      },
    ],
  ])("%s is named as possible tampering with %s", async (name, _, tamper) => {
    const { list } = told();
    tamper();
    const { code, lines } = await list();
    expect(code).toBe(1);
    const said = lines.filter((line) => line.startsWith("possible tampering"));
    expect(said).toEqual([
      expect.stringContaining(`"${name}" is in the system log but missing from this host's record, fingerprint `),
    ]);
  });

  test("an entry older than the days this host tells of is no loss, and a log nobody may read is said", async () => {
    const { marks, list } = told();
    marks.push({ at: new Date(Date.now() - 8 * 24 * 60 * 60_000).toISOString(), name: "old", fingerprint: "AAAA" });
    expect((await list()).code).toBe(0);
    const closed: SystemLog = { write: async () => {}, read: async () => ({ unavailable: "Must be admin" }) };
    const { code, lines } = await list(closed);
    expect(code).toBe(0);
    expect(lines.at(-1)).toBe(
      "this system's own log cannot be read here, so only this host's record is shown: Must be admin",
    );
  });
});
