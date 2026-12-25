import { MESH_APPROVAL_DOC, MESH_OFFER_DOC } from "@doriface/protocol";
import { describe, expect, test } from "bun:test";
import { memoryStore } from "../storage/idb.ts";
import { AdmissionEnded } from "./admission.ts";
import { MembershipStore } from "./membership.ts";
import type { JoinWith, OwnJoin } from "./this-computer.ts";
import {
  CODE,
  OWN_NONCE,
  NOBODY,
  pendingOf,
  anotherJoin,
  thisComputer,
  contextOn,
  denied,
  joinShowing,
  talkOn,
} from "./this-computer.test-support.ts";

describe("the desktop app approves its own join on its own computer's host, and nothing else", () => {
  test("its own join, matched by join id, card id, device key and code, is approved and the device adopts the host", async () => {
    const computer = thisComputer();
    const adopted: string[] = [];
    const { join, confirmed } = joinShowing(computer, (own) => [pendingOf(own)]);
    await talkOn(computer, join, adopted)(NOBODY, await contextOn(new MembershipStore(memoryStore())));

    expect(computer.written.find((write) => write.name === MESH_OFFER_DOC)?.value).toMatchObject({
      client: true,
      own: true,
    });
    expect(confirmed).toEqual([true]);
    expect(computer.approved).toEqual([OWN_NONCE]);
    expect(adopted).toEqual([computer.host.hostId]);
  });

  test("its own join is approved on a host that shows no code, and another device's there is not", async () => {
    const computer = thisComputer();
    const [ownOnly, other] = [pendingOf, anotherJoin].map((make) => (own: OwnJoin) => {
      const { code: _hidden, ...shown } = make(own);
      return shown;
    });
    const { join } = joinShowing(computer, (own) =>
      [other?.(own), ownOnly?.(own)].filter((held) => held !== undefined),
    );
    await talkOn(computer, join)(NOBODY, await contextOn(new MembershipStore(memoryStore())));

    expect(computer.approved).toEqual([OWN_NONCE]);
    expect(computer.written.find((write) => write.name === MESH_APPROVAL_DOC)?.value).toMatchObject({ code: CODE });
  });

  test("another device's join with the same code is not approved and stays pending", async () => {
    const computer = thisComputer();
    const other = anotherJoin();
    const { join } = joinShowing(computer, (own) => [other, pendingOf(own)]);
    await talkOn(computer, join)(NOBODY, await contextOn(new MembershipStore(memoryStore())));

    expect(computer.approved).toEqual([OWN_NONCE]);
    expect(computer.pending()).toContainEqual(other);
  });

  test("with only another device's join pending, nothing is approved and the attempt ends at its deadline", async () => {
    const computer = thisComputer();
    const other = anotherJoin();
    const join: JoinWith = async (_offer, _context, confirm) => {
      computer.show(other);
      const answer = confirm(CODE, OWN_NONCE);
      computer.expire();
      await answer;
    };
    const attempt = talkOn(computer, join)(NOBODY, await contextOn(new MembershipStore(memoryStore())));

    await expect(attempt).rejects.toThrow("This computer's host did not show this device's join.");
    expect(computer.written.filter((write) => write.name === MESH_APPROVAL_DOC)).toEqual([]);
    expect(computer.pending()).toEqual([other]);
  });

  test("a join the host already answered is not answered again: the admission ends with the reason", async () => {
    const computer = thisComputer({ [MESH_APPROVAL_DOC]: { approve: OWN_NONCE, code: CODE, decided: false } });
    const { join } = joinShowing(computer, (own) => [pendingOf(own)]);
    const attempt = talkOn(computer, join)(NOBODY, await contextOn(new MembershipStore(memoryStore())));

    await expect(attempt).rejects.toBeInstanceOf(AdmissionEnded);
    expect(computer.written.filter((write) => write.name === MESH_APPROVAL_DOC)).toEqual([]);
  });

  test("a join the host denied ends the admission instead of being asked again", async () => {
    const computer = thisComputer();
    const attempt = talkOn(computer, denied)(NOBODY, await contextOn(new MembershipStore(memoryStore())));

    await expect(attempt).rejects.toBeInstanceOf(AdmissionEnded);
  });
});
