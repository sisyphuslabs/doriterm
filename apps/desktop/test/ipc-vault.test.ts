import { describe, expect, test } from "bun:test";
import { meshIdOf } from "@doriface/mesh";
import {
  EMPTY_VAULT,
  joinRecipient,
  localKeyholder,
  maintain,
  serveKeyholder,
  splitRecipient,
  type VaultDoc,
} from "@doriface/vault";
import { ed25519 } from "@noble/curves/ed25519.js";
import { admit, found, revoke, withChainNumbers } from "../../../packages/mesh/test/fixtures/records.ts";
import { keyOf, signScenario } from "../../../packages/mesh/test/fixtures/signed.ts";
import { contextOf, type TestDevice, testDevice } from "../../../packages/vault/src/testing.ts";
import { vaultHandlers } from "../src/main/ipc-vault-handlers.ts";
import { type KeyChange, type VaultPin, vaultPolicy } from "../src/main/vault-policy.ts";

const ORIGIN = "app://doriface";
const app = { senderFrame: { url: `${ORIGIN}/settings` } };
const foreign = { senderFrame: { url: "https://evil.example/" } };

/** This computer's host "host" founds the mesh and admits its member "laptop" and the member "phone". */
function mesh() {
  const { records } = signScenario(
    withChainNumbers([found("f", "host"), admit("a", "host", "laptop", ["f"]), admit("b", "host", "phone", ["a"])]),
  );
  const [first] = records;
  if (first === undefined) throw new Error("no found record");
  return { records, id: meshIdOf(first) };
}

const signerOf = (name: string) => {
  const key = keyOf(name);
  return { signPub: key.pub, sign: async (message: Uint8Array) => ed25519.sign(message, key.secret) };
};

/** `device` announcing its vault key for member `name` in mesh `id`. */
async function announced(doc: VaultDoc, device: TestDevice, name: string, id: string, members: readonly string[]) {
  const ctx = { ...contextOf(device, []), mesh: id, members: new Set(members), self: signerOf(name) };
  return maintain(doc, ctx);
}

async function rig(
  opts: { anchor?: string | undefined; confirm?: boolean; acceptKeyChange?: boolean } = { anchor: keyOf("host").pub },
) {
  const computer = await testDevice();
  const asked: VaultPin[] = [];
  const keyChanges: KeyChange[] = [];
  const served = serveKeyholder(localKeyholder(computer.deviceKey));
  let pin: VaultPin | undefined;
  const policy = vaultPolicy({
    pins: {
      load: async () => pin,
      save: async (next) => {
        pin = next;
      },
    },
    ownRecipient: async () => computer.deviceKey.recipient,
    anchor: async () => opts.anchor,
    confirm: async (next) => {
      asked.push(next);
      return opts.confirm === true;
    },
    confirmKeyChange: async (change) => {
      keyChanges.push(change);
      return opts.acceptKeyChange === true;
    },
  });
  const handlers = vaultHandlers({ origin: ORIGIN, serve: async () => served, policy });
  const tier = Object(await handlers.keyholder(app, { op: "generate", gen: 1 }));
  return { computer, handlers, tierId: String(tier.id), asked, pin: () => pin, keyChanges };
}

describe("the vault keyholder over IPC", () => {
  test("answers the app's own page with handles, never a key", async () => {
    const { computer, handlers } = await rig();
    expect(await handlers.keyholder(app, { op: "info" })).toEqual({
      recipient: computer.deviceKey.recipient,
      protection: "non-extractable",
    });
    const created = await handlers.keyholder(app, { op: "generate", gen: 1 });
    expect(Object.keys(Object(created)).toSorted()).toEqual(["gen", "id", "publicKey"]);
    expect(JSON.stringify(created)).not.toContain("AGE-SECRET-KEY");
  });

  test("refuses another origin or a detached frame before touching the key", async () => {
    const { handlers } = await rig();
    await expect(handlers.keyholder(foreign, { op: "info" })).rejects.toThrow("refused IPC");
    await expect(handlers.keyholder({ senderFrame: null }, { op: "info" })).rejects.toThrow("refused IPC");
    await expect(handlers.context(foreign, {})).rejects.toThrow("refused IPC");
  });

  test("has no raw unseal: a request to open arbitrary ciphertext is refused", async () => {
    const { handlers } = await rig();
    await expect(handlers.keyholder(app, { op: "unseal", sealed: new Uint8Array(9) })).rejects.toThrow(
      "not a keyholder request",
    );
  });
});

describe("recipient choice (#2828)", () => {
  test("the page cannot have the tier key wrapped to a recipient that is not a mesh member", async () => {
    const { handlers, tierId } = await rig();
    const outsider = await testDevice();
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: outsider.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
    const { records, id } = mesh();
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc: EMPTY_VAULT });
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: outsider.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
  });

  test("a member's announced vault key and this computer's own key get their wraps", async () => {
    const { computer, handlers, tierId } = await rig();
    const { records, id } = mesh();
    const members = [keyOf("host").pub, keyOf("laptop").pub, keyOf("phone").pub];
    const phone = await testDevice();
    const doc = await announced(EMPTY_VAULT, phone, "phone", id, members);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc });
    const sealed = await Promise.all(
      [phone.deviceKey.recipient, computer.deviceKey.recipient].map((recipient) =>
        handlers.keyholder(app, { op: "wrap", id: tierId, recipient }),
      ),
    );
    for (const wrap of sealed) expect(wrap).toBeInstanceOf(Uint8Array);
  });

  test("a new recipient the page announces for this member, signed with its card key, gets no wrap", async () => {
    const { handlers, tierId } = await rig();
    const { records, id } = mesh();
    const members = [keyOf("host").pub, keyOf("laptop").pub, keyOf("phone").pub];
    const pageKey = await testDevice();
    const doc = await announced(EMPTY_VAULT, pageKey, "laptop", id, members);
    expect(Object.keys(doc.devices)).toContain(keyOf("laptop").pub);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc });
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: pageKey.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
  });

  test("a device record signed by a key outside the mesh records gets no wrap", async () => {
    const { handlers, tierId } = await rig();
    const { records, id } = mesh();
    const stranger = await testDevice();
    const doc = await announced(EMPTY_VAULT, stranger, "mallory", id, [keyOf("mallory").pub]);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc });
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: stranger.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
  });

  test("after the first context, one naming another mesh or member is refused and allows nothing", async () => {
    const { handlers, tierId } = await rig();
    const { records, id } = mesh();
    const members = [keyOf("host").pub, keyOf("laptop").pub, keyOf("phone").pub];
    const phone = await testDevice();
    const doc = await announced(EMPTY_VAULT, phone, "phone", id, members);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc });
    await expect(handlers.context(app, { mesh: id, self: keyOf("phone").pub, records, doc })).rejects.toThrow(
      "another mesh or member",
    );
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: phone.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
  });

  test("records that do not found the pinned mesh are refused", async () => {
    const { handlers } = await rig();
    const { records } = mesh();
    await expect(
      handlers.context(app, { mesh: "another-mesh", self: keyOf("laptop").pub, records, doc: EMPTY_VAULT }),
    ).rejects.toThrow("do not found");
  });

  test("a revoke seen once stays: a later context that leaves it out does not bring the removed member back", async () => {
    const { handlers, tierId } = await rig();
    const scenario = signScenario(
      withChainNumbers([
        found("f", "host"),
        admit("a", "host", "laptop", ["f"]),
        admit("b", "host", "phone", ["a"]),
        revoke("r", "host", ["phone"], ["b"]),
      ]),
    );
    const [first] = scenario.records;
    if (first === undefined) throw new Error("no found record");
    const id = meshIdOf(first);
    const phone = await testDevice();
    const doc = await announced(EMPTY_VAULT, phone, "phone", id, [
      keyOf("host").pub,
      keyOf("laptop").pub,
      keyOf("phone").pub,
    ]);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records: scenario.records, doc });
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: phone.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
    const withoutRevoke = scenario.records.slice(0, 3);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records: withoutRevoke, doc });
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: phone.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
  });
});

/** A mesh the page can build alone: its own member key founds it and admits a "phone" it controls. */
function forged() {
  const { records } = signScenario(withChainNumbers([found("f", "laptop"), admit("a", "laptop", "phone", ["f"])]));
  const [first] = records;
  if (first === undefined) throw new Error("no found record");
  return { records, id: meshIdOf(first) };
}

describe("the pin's trust root (#2828 security read)", () => {
  test("renderer offers a self-consistent forged mesh first -> main refuses to pin it", async () => {
    const { handlers, tierId, asked, pin } = await rig();
    const fake = forged();
    const phone = await testDevice();
    const doc = await announced(EMPTY_VAULT, phone, "phone", fake.id, [keyOf("laptop").pub, keyOf("phone").pub]);
    await expect(
      handlers.context(app, { mesh: fake.id, self: keyOf("laptop").pub, records: fake.records, doc }),
    ).rejects.toThrow("host is not in that mesh");
    expect(asked).toEqual([{ mesh: fake.id, self: keyOf("laptop").pub }]);
    expect(pin()).toBeUndefined();
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: phone.deviceKey.recipient }),
    ).rejects.toThrow("not a member");

    const real = mesh();
    await handlers.context(app, { mesh: real.id, self: keyOf("laptop").pub, records: real.records, doc: EMPTY_VAULT });
    expect(pin()).toMatchObject({ mesh: real.id, self: keyOf("laptop").pub });
  });

  test("a mesh this computer's host is a member of is pinned without asking", async () => {
    const { handlers, asked, pin } = await rig();
    const { records, id } = mesh();
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc: EMPTY_VAULT });
    expect(asked).toEqual([]);
    expect(pin()).toMatchObject({ mesh: id, self: keyOf("laptop").pub });
  });

  test("with no host key here, the pin waits for the owner's confirmation in main's dialog", async () => {
    const refused = await rig({ anchor: undefined, confirm: false });
    const { records, id } = mesh();
    await expect(
      refused.handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc: EMPTY_VAULT }),
    ).rejects.toThrow("did not confirm");
    expect(refused.pin()).toBeUndefined();
    const confirmed = await rig({ anchor: undefined, confirm: true });
    await confirmed.handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc: EMPTY_VAULT });
    expect(confirmed.pin()).toMatchObject({ mesh: id, self: keyOf("laptop").pub });
  });
});

describe("another member's changed vault key (#2828 part 2)", () => {
  test("main keeps wrapping to the pinned key, never the new one, until the owner confirms the change", async () => {
    const { handlers, tierId, keyChanges } = await rig();
    const { records, id } = mesh();
    const members = [keyOf("host").pub, keyOf("laptop").pub, keyOf("phone").pub];
    const phone = await testDevice();
    const first = await announced(EMPTY_VAULT, phone, "phone", id, members);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc: first });

    const replaced = await testDevice();
    const later = await announced(first, replaced, "phone", id, members);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc: later });

    expect(
      await handlers.keyholder(app, { op: "wrap", id: tierId, recipient: phone.deviceKey.recipient }),
    ).toBeInstanceOf(Uint8Array);
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: replaced.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
    expect(keyChanges).toEqual([
      {
        member: keyOf("phone").pub,
        name: expect.any(String),
        from: phone.deviceKey.recipient,
        to: replaced.deviceKey.recipient,
      },
    ]);
  });
});

describe("a member that updates to hybrid wraps (#3404)", () => {
  test("its first hybrid key is taken without a question; another one after that waits for the owner", async () => {
    const { handlers, tierId, keyChanges } = await rig();
    const { records, id } = mesh();
    const members = [keyOf("host").pub, keyOf("laptop").pub, keyOf("phone").pub];
    const phone = await testDevice();
    const { recipient } = splitRecipient(phone.key.recipient);
    const context = async (key: string): Promise<void> => {
      const device = { ...phone, key: { ...phone.key, recipient: key } };
      const doc = await announced(EMPTY_VAULT, device, "phone", id, members);
      await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc });
    };
    const wrapTo = (key: string) => handlers.keyholder(app, { op: "wrap", id: tierId, recipient: key });

    await context(recipient);
    await context(phone.key.recipient);
    expect(await wrapTo(phone.key.recipient)).toBeInstanceOf(Uint8Array);
    expect(keyChanges).toEqual([]);

    // The old announcement, replayed without the hybrid key, neither asks nor takes the pinned key away.
    await context(recipient);
    expect(await wrapTo(phone.key.recipient)).toBeInstanceOf(Uint8Array);
    expect(keyChanges).toEqual([]);

    const { hybrid } = splitRecipient((await testDevice()).key.recipient);
    const swapped = joinRecipient({ recipient, hybrid });
    await context(swapped);
    await expect(wrapTo(swapped)).rejects.toThrow("not a member");
    expect(keyChanges.map(({ from, to }) => [from, to])).toEqual([[phone.key.recipient, swapped]]);
  });
});

describe("the owner's answer on a changed key (#2828 part 2)", () => {
  test("a change the owner confirms in main's dialog is adopted, and the old key gets no more wraps", async () => {
    const { handlers, tierId, keyChanges } = await rig({ anchor: keyOf("host").pub, acceptKeyChange: true });
    const { records, id } = mesh();
    const members = [keyOf("host").pub, keyOf("laptop").pub, keyOf("phone").pub];
    const phone = await testDevice();
    const first = await announced(EMPTY_VAULT, phone, "phone", id, members);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records, doc: first });
    const replaced = await testDevice();
    await handlers.context(app, {
      mesh: id,
      self: keyOf("laptop").pub,
      records,
      doc: await announced(first, replaced, "phone", id, members),
    });
    expect(keyChanges).toHaveLength(1);
    expect(
      await handlers.keyholder(app, { op: "wrap", id: tierId, recipient: replaced.deviceKey.recipient }),
    ).toBeInstanceOf(Uint8Array);
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: phone.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
  });

  test("revoking the member drops its pin in main: it gets no wrap, and nobody is asked", async () => {
    const { handlers, tierId, keyChanges, pin } = await rig();
    const scenario = signScenario(
      withChainNumbers([
        found("f", "host"),
        admit("a", "host", "laptop", ["f"]),
        admit("b", "host", "phone", ["a"]),
        revoke("r", "host", ["phone"], ["b"]),
      ]),
    );
    const [first] = scenario.records;
    if (first === undefined) throw new Error("no found record");
    const id = meshIdOf(first);
    const phone = await testDevice();
    const members = [keyOf("host").pub, keyOf("laptop").pub, keyOf("phone").pub];
    const doc = await announced(EMPTY_VAULT, phone, "phone", id, members);
    const before = scenario.records.slice(0, 3);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records: before, doc });
    expect(pin()?.recipients?.[keyOf("phone").pub]).toBe(phone.deviceKey.recipient);
    await handlers.context(app, { mesh: id, self: keyOf("laptop").pub, records: scenario.records, doc });
    expect(pin()?.recipients?.[keyOf("phone").pub]).toBeUndefined();
    expect(keyChanges).toEqual([]);
    await expect(
      handlers.keyholder(app, { op: "wrap", id: tierId, recipient: phone.deviceKey.recipient }),
    ).rejects.toThrow("not a member");
  });
});
