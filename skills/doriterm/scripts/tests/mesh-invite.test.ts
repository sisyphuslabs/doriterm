import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { coreError, DoritermError } from "../src/errors.ts";
import type { Control } from "../src/host.ts";
import type { Raw } from "../src/json.ts";
import { hostIdOf, meshApi } from "../src/mesh.ts";
import { scratchDir } from "./support/scratch.ts";

const LINK_SECRET = Buffer.alloc(32, 7).toString("base64url");
const SECRET = "doriface://pair#h=abc&p=TOPSECRETTOPSECRET";

const lastBytes = async (key: CryptoKey): Promise<Uint8Array> =>
  new Uint8Array(await crypto.subtle.exportKey("pkcs8", key)).subarray(-32);

const pairOf = (generated: CryptoKey | CryptoKeyPair): CryptoKeyPair => {
  if ("privateKey" in generated) return generated;
  throw new Error("expected a key pair");
};

const hostState = async () => {
  const dir = scratchDir();
  const noise = pairOf(await crypto.subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]));
  const sign = pairOf(
    await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]),
  );
  const pub = async (key: CryptoKey) => new Uint8Array(await crypto.subtle.exportKey("raw", key));
  writeFileSync(
    join(dir, "host-keys.json"),
    JSON.stringify({
      noiseSecret: Buffer.from(await lastBytes(noise.privateKey)).toString("base64url"),
      signSecret: Buffer.from(await lastBytes(sign.privateKey)).toString("base64url"),
    }),
  );
  return { dir, noisePub: await pub(noise.publicKey), signPub: await pub(sign.publicKey) };
};

const host = (
  answer: (request: Raw) => unknown = () => ({ linkSecret: LINK_SECRET, expiresAt: 0 }),
) => {
  const sent: Raw[] = [];
  const control: Control = (request) => {
    sent.push(request);
    return Promise.resolve().then(() => answer(request));
  };
  return { sent, control };
};

const kindOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "resolved",
    (error: unknown) => (error instanceof DoritermError ? error.code : String(error)),
  );

describe("the link offer builds", () => {
  test("carries what the product's parsePairingLink accepts, field by field", async () => {
    const state = await hostState();
    const offer = await meshApi(host().control, () => state.dir).offer();

    const url = new URL(offer.link);
    const fragment = new URLSearchParams(url.hash.slice(1));
    const key = (name: string) => fragment.get(name) ?? "";

    expect([url.protocol, url.host, url.pathname, url.search]).toEqual([
      "doriface:",
      "pair",
      "",
      "",
    ]);
    expect([key("k").length, key("s").length, key("p").length]).toEqual([43, 43, 43]);
    expect(Buffer.from(key("k"), "base64url")).toEqual(Buffer.from(state.noisePub));
    expect(Buffer.from(key("s"), "base64url")).toEqual(Buffer.from(state.signPub));
    expect(key("h")).toBe(hostIdOf(state.signPub));
    expect(key("p")).toBe(LINK_SECRET);
    expect(key("r")).toBe("wss://relay-doriface.omo.dev");
    expect(key("m")).toBe("1");
  });

  test("missing keys and a reply with no linkSecret are typed errors", async () => {
    const state = await hostState();
    const empty = scratchDir();

    expect(await kindOf(meshApi(host().control, () => empty).offer())).toBe("no_host_keys");
    expect(
      await kindOf(meshApi(host(() => ({ expiresAt: 0 })).control, () => state.dir).offer()),
    ).toBe("bad_reply");
  });
});

describe("the invite file", () => {
  test("is created 0600 and holds the link", async () => {
    const state = await hostState();
    const file = join(scratchDir(), "invite");

    await meshApi(host().control, () => state.dir).invite(file);

    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(await Bun.file(file).text()).toStartWith("doriface://pair#");
  });

  test.each(["file", "symlink", "directory"])(
    "is refused at a path that holds a %s, and no offer is opened",
    async (kind) => {
      const state = await hostState();
      const dir = scratchDir();
      const file = join(dir, "invite");
      if (kind === "file") writeFileSync(file, "keep me");
      if (kind === "symlink") symlinkSync(join(dir, "elsewhere"), file);
      if (kind === "directory") mkdirSync(file);
      const quiet = host();

      expect(await kindOf(meshApi(quiet.control, () => state.dir).invite(file))).toBe("usage");
      expect(quiet.sent).toEqual([]);
      expect(existsSync(join(dir, "elsewhere"))).toBe(false);
    },
  );

  test("is removed when the offer fails after it was created", async () => {
    const state = await hostState();
    const file = join(scratchDir(), "invite");

    await kindOf(meshApi(host(() => null).control, () => state.dir).invite(file));

    expect(existsSync(file)).toBe(false);
  });
});

describe("a path the invite cannot use", () => {
  test("a folder that does not exist is refused, nothing is created and no offer is opened", async () => {
    const state = await hostState();
    const { sent, control } = host();
    const missing = join(scratchDir(), "a", "b");

    const error = await meshApi(control, () => state.dir)
      .invite(join(missing, "invite"))
      .catch((caught: unknown) => caught);

    expect(error instanceof DoritermError ? error.code : "none").toBe("usage");
    expect(existsSync(join(missing, ".."))).toBe(false);
    expect(sent).toEqual([]);
  });

  test("joining from a missing path or a folder is a usage error and sends nothing", async () => {
    const { sent, control } = host();
    const dir = scratchDir();
    const mesh = meshApi(control, () => dir);

    const kinds = await Promise.all(
      [join(dir, "nope"), dir].map((path) =>
        mesh.join(path).then(
          () => "resolved",
          (error: unknown) => (error instanceof DoritermError ? error.code : "untyped"),
        ),
      ),
    );

    expect(kinds).toEqual(["usage", "usage"]);
    expect(sent).toEqual([]);
    expect(existsSync(dir)).toBe(true);
  });
});

describe("joining from a path that is not a plain invite", () => {
  test("a file that does not start with a link or code is refused and left as it is", async () => {
    const { sent, control } = host();
    const file = join(scratchDir(), "notes.txt");
    writeFileSync(file, "shopping list\nmilk\n");

    const error = await meshApi(control, () => "/absent")
      .join(file)
      .catch((thrown: unknown) => thrown);

    expect(error instanceof DoritermError ? error.code : error).toBe("usage");
    expect(existsSync(file)).toBe(true);
    expect(sent).toEqual([]);
  });

  test("a first line that only looks like a pairing code is not one when more follows", async () => {
    const { sent, control } = host();
    const dir = scratchDir();
    writeFileSync(join(dir, "list.txt"), "Shopping\nmilk\neggs\n");
    writeFileSync(join(dir, "code.txt"), "\n  7KQ2-M9XP \n\n");

    const refused = await meshApi(control, () => "/absent")
      .join(join(dir, "list.txt"))
      .catch((thrown: unknown) => thrown);
    await meshApi(control, () => "/absent").join(join(dir, "code.txt"));

    expect(refused instanceof DoritermError ? refused.kind : refused).toBe("usage");
    expect(existsSync(join(dir, "list.txt"))).toBe(true);
    expect(sent.map((request) => request["target"])).toEqual(["7KQ2-M9XP"]);
    expect(existsSync(join(dir, "code.txt"))).toBe(false);
  });

  test("a link to the invite leaves neither the link nor the file it points at", async () => {
    const { control } = host(() => ({ meshId: "m", hostId: "h" }));
    const dir = scratchDir();
    writeFileSync(join(dir, "invite"), `${SECRET}\n`, { mode: 0o600 });
    symlinkSync(join(dir, "invite"), join(dir, "pointer"));

    await meshApi(control, () => "/absent").join(join(dir, "pointer"));

    expect([existsSync(join(dir, "pointer")), existsSync(join(dir, "invite"))]).toEqual([
      false,
      false,
    ]);
  });
});

describe("joining with a pasted invite", () => {
  const WEB = SECRET.replace("doriface://", "https://app.example/");

  test.each([
    ["the command", `doriterm join '${SECRET}'`, SECRET],
    ["a link after a space", ` ${SECRET}\n`, SECRET],
    ["a quoted link", `"${SECRET}"`, SECRET],
    ["a web link", WEB, WEB],
  ])("%s sends its link", async (_, pasted, link) => {
    const { sent, control } = host();

    await meshApi(control, () => "/absent").join(pasted);

    expect(sent.map((request) => request["target"])).toEqual([link]);
  });

  test.each([
    ["broken by a line end", SECRET.replace("#", "\n#")],
    ["without its start", SECRET.slice(SECRET.indexOf("#"))],
  ])("a link %s is refused and not repeated", async (_, pasted) => {
    const { sent, control } = host();

    const error = await meshApi(control, () => "/absent")
      .join(pasted)
      .catch((thrown: unknown) => thrown);

    expect(error instanceof DoritermError ? error.kind : error).toBe("usage");
    expect(JSON.stringify([String(error), error])).not.toContain("TOPSECRET");
    expect(sent).toEqual([]);
  });
});

describe("joining from a file", () => {
  test("sends the first non-blank line and removes the file", async () => {
    const file = join(scratchDir(), "link");
    writeFileSync(file, `\n  ${SECRET}  \nsecond line\n`, { mode: 0o600 });
    const joined = host(() => ({ meshId: "m", hostId: "h" }));

    expect(await meshApi(joined.control, () => "/absent").join(file)).toEqual({
      meshId: "m",
      hostId: "h",
    });
    expect(joined.sent.map((request) => request["target"])).toEqual([SECRET]);
    expect(existsSync(file)).toBe(false);
  });

  test("a refusal removes the file and its message carries no part of the link", async () => {
    const file = join(scratchDir(), "link");
    writeFileSync(file, `'${SECRET}'\n`, { mode: 0o600 });
    const refusing: Control = (request) =>
      Promise.reject(
        coreError(
          "host_refused",
          `the host refused mesh-join: expected a hostId, got ${JSON.stringify(request["target"])}`,
        ),
      );

    const error = await meshApi(refusing, () => "/absent")
      .join(file)
      .catch((thrown: unknown) => thrown);

    expect(error instanceof DoritermError ? error.code : error).toBe("host_refused");
    expect(String(error instanceof Error ? error.message : error)).not.toContain("TOPSECRET");
    expect(existsSync(file)).toBe(false);
  });
});
