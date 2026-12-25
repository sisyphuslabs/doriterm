import { MESH_APPROVAL_DOC, type JsonValue } from "@doriface/protocol";
import { expect, test } from "bun:test";
import { answerMeshApproval } from "./approval-doc.ts";
import { PendingJoins } from "./pending-joins.ts";

test.each(["device", "agent", "client", "machine"] as const)(
  "wrong digits for a %s say how many tries are left, and the last one ends the request",
  async (kind) => {
    const pending = new PendingJoins();
    const decision = pending.ask({
      nonce: "join",
      name: "joiner",
      hostId: "host",
      noisePub: "noise",
      fingerprint: "fingerprint",
      kind,
      expiresAt: Date.now() + 60_000,
      code: "123 456",
      joinerConfirmed: true,
    });
    const answer = async (code: string): Promise<JsonValue> => {
      let value: JsonValue = { approve: "join", code };
      const store = {
        get: async () => ({ value, version: 1 }),
        set: async (_name: string, next: JsonValue) => {
          value = next;
          return { version: 2 };
        },
      };
      await answerMeshApproval(store, (nonce, approve, shown) => pending.decide(nonce, approve, shown));
      return value;
    };
    expect(await answer("999 999")).toEqual({ approve: "join", error: expect.any(String), triesLeft: 2 });
    expect(await answer("")).toMatchObject({ triesLeft: 1 });
    expect(await answer("999999")).toMatchObject({ triesLeft: 0 });
    expect(await decision).toBe("denied");
    expect(await answer("123 456")).toMatchObject({ decided: false });
  },
);

test.each([undefined, "999 999", "123 456"])(
  "document approval with code %s reaches the real pending decision",
  async (code) => {
    const pending = new PendingJoins();
    const decision = pending.ask({
      nonce: "join",
      name: "browser",
      hostId: "host",
      noisePub: "noise",
      fingerprint: "fingerprint",
      kind: "client",
      expiresAt: Date.now() + 60_000,
      code: "123 456",
      joinerConfirmed: false,
    });
    pending.confirm("join");
    let value: JsonValue = { approve: "join", ...(code === undefined ? {} : { code }) };
    const store = {
      get: async () => ({ value, version: 1 }),
      set: async (name: string, next: JsonValue) => {
        expect(name).toBe(MESH_APPROVAL_DOC);
        value = next;
        return { version: 2 };
      },
    };
    await answerMeshApproval(store, (nonce, approve, shown) => pending.decide(nonce, approve, shown));
    expect(value).not.toHaveProperty("code");
    if (code === "123 456") expect(await decision).toBe("approved");
    else {
      expect(pending.list()).toHaveLength(1);
      expect(value).toMatchObject(
        code === undefined
          ? { error: "update this client to approve" }
          : { error: "the code does not match, 2 tries left", triesLeft: 2 },
      );
      pending.decide("join", false);
      expect(await decision).toBe("denied");
    }
  },
);
