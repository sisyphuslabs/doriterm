import { JoinRefused } from "@doriface/mesh/join";
import { MESH_OFFER_DOC, MESH_STATUS_DOC } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import type { MemberTarget } from "../connection/settings.ts";
import { memoryStore } from "../storage/idb.ts";
import { AdmissionEnded } from "./admission.ts";
import { joinedStore, meshFixture } from "./mesh-fixture.test-support.ts";
import { MembershipStore } from "./membership.ts";
import { thisComputerTalk } from "./this-computer.ts";
import {
  NOW,
  OWN_NONCE,
  statusWith,
  NOBODY,
  pendingOf,
  thisComputer,
  contextOn,
  joinShowing,
  talkOn,
} from "./this-computer.test-support.ts";

describe("when the desktop app asks its own computer's host to take it in", () => {
  test("an expired invite ends the admission before any join", async () => {
    const computer = thisComputer({}, "expired");
    let joins = 0;
    const attempt = talkOn(computer, async () => void (joins += 1))(
      NOBODY,
      await contextOn(new MembershipStore(memoryStore())),
    );

    await expect(attempt).rejects.toBeInstanceOf(AdmissionEnded);
    expect(joins).toBe(0);
  });

  test("while this computer's host is not up on its relay, no invite is asked for and nothing is dialled", async () => {
    const computer = thisComputer({ [MESH_STATUS_DOC]: statusWith("reconnecting") });
    let joins = 0;
    const attempt = talkOn(computer, async () => void (joins += 1))(
      NOBODY,
      await contextOn(new MembershipStore(memoryStore())),
    );
    computer.expire();

    await expect(attempt).rejects.toThrow("This computer's host is not in a mesh on the relay yet.");
    await expect(attempt).rejects.not.toBeInstanceOf(AdmissionEnded);
    expect(computer.written).toEqual([]);
    expect(joins).toBe(0);
  });

  test("a host in no mesh yet publishes no status: its invite is asked at once, as that is what forms its mesh", async () => {
    const computer = thisComputer({ [MESH_STATUS_DOC]: null });
    const { join, confirmed } = joinShowing(computer, (own) => [pendingOf(own)]);
    await talkOn(computer, join)(NOBODY, await contextOn(new MembershipStore(memoryStore())));

    expect(confirmed).toEqual([true]);
    expect(computer.approved).toEqual([OWN_NONCE]);
  });

  test("once the host's uplink comes up, the same attempt asks for its invite and joins", async () => {
    const computer = thisComputer({ [MESH_STATUS_DOC]: statusWith("reconnecting") });
    const { join, confirmed } = joinShowing(computer, (own) => [pendingOf(own)]);
    const attempt = talkOn(computer, join)(NOBODY, await contextOn(new MembershipStore(memoryStore())));
    expect(computer.written).toEqual([]);
    computer.write(MESH_STATUS_DOC, statusWith("up"));
    await attempt;

    expect(confirmed).toEqual([true]);
    expect(computer.approved).toEqual([OWN_NONCE]);
  });

  test("an invite open for someone else on this computer is left alone: the device asks again later", async () => {
    const open = { request: "a-phone-being-added", link: "doriface://pair#x", expiresAt: NOW + 60_000 };
    const computer = thisComputer({ [MESH_OFFER_DOC]: open });
    let joins = 0;
    const attempt = talkOn(computer, async () => void (joins += 1))(
      NOBODY,
      await contextOn(new MembershipStore(memoryStore())),
    );

    await expect(attempt).rejects.toBeInstanceOf(JoinRefused);
    await expect(attempt).rejects.not.toBeInstanceOf(AdmissionEnded);
    expect(computer.docs.get(MESH_OFFER_DOC)?.value).toEqual(open);
    expect(joins).toBe(0);
  });

  test("a member refreshes from this computer's machine with the key its mesh view holds for it", async () => {
    const storage = memoryStore();
    const mesh = meshFixture(["studio", "workshop"]);
    const self = mesh.hostIds[0] ?? "";
    const computer = thisComputer();
    const refreshed: MemberTarget[] = [];
    const adopted: string[] = [];
    const talk = thisComputerTalk({
      calls: computer.calls,
      refresh: async (member) => void refreshed.push(member),
      adopt: (hostId) => void adopted.push(hostId),
      now: () => NOW,
    });
    const bundle = await joinedStore(storage, mesh, "");
    await talk({ ...NOBODY, hostId: self }, await contextOn(bundle, storage));

    expect(refreshed.map((member) => member.hostId)).toEqual([self]);
    expect(refreshed[0]?.hostKey).not.toBe("");
    expect(adopted).toEqual([self]);
    expect(computer.written).toEqual([]);
  });
});
